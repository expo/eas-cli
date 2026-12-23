import * as expoConfig from '@expo/config/build/Config';
import { EasJson } from '@expo/eas-json';
import * as prebuildConfig from '@expo/prebuild-config/build/getPrebuildConfig';
import fs from 'fs-extra';
import { fs as memfs, vol } from 'memfs';
import prompts, { Choice, PromptObject } from 'prompts';
import { Readable } from 'stream';
import { setImmediate } from 'timers/promises';
import { format, stripVTControlCharacters } from 'util';

import { FakeAppleAccount } from './fakeAppleAccount';
import { FakeEasServer } from './fakeEasServer';
import { getMockOclifConfig } from './utils';
import * as graphqlClient from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { testAppJson } from '../../credentials/__tests__/fixtures-constants';
import * as appleLogin from '../../credentials/ios/appstore/authenticate';
import * as json from '../../utils/json';

if (fs.readFileSync !== memfs.readFileSync) {
  throw new Error(`runEasAsync needs a fake file system. Add "jest.mock('fs');" to the test file.`);
}

// The first run in a test file loads the command and everything that it imports.
jest.setTimeout(30_000);

const projectDir = process.cwd();
Object.assign(process.env, {
  DISABLE_EAS_ANALYTICS: '1',
  EAS_PROJECT_ROOT: projectDir,
  EXPO_TOKEN: 'test-token',
});

interface Options {
  server: FakeEasServer;
  apple?: FakeAppleAccount;
  /** The `build` part of `eas.json`. */
  build?: EasJson['build'];
  /** The app config, as a function of the environment. */
  appConfig?: (env: NodeJS.ProcessEnv) => object;
  /** Other project files, by relative path. */
  files?: Record<string, string>;
  /** The current directory of the person, relative to the project. It must exist in this package. */
  directory?: string;
  /**
   * What a person selects or types in the terminal: the message of each prompt, and the first line
   * of the choice (`yes`, `no` or `default` for a confirmation) or the text, in order. Without this
   * option, stdin is not a terminal.
   */
  answers?: [message: string, answer: string][];
  /** The text that another program pipes to stdin. */
  stdin?: string;
}

/**
 * Runs `eas <commandId> <argv>` with the real context and error handler of the command. Only the EAS
 * API, Apple, the terminal, the file system and the evaluation of the app config are replaced.
 * The test fails if the prompts are not exactly the prompts in `answers`.
 */
export async function runEasAsync(
  commandId: string,
  argv: string[],
  {
    server,
    apple = new FakeAppleAccount(),
    build = { production: {} },
    appConfig = () => testAppJson,
    files,
    directory = '.',
    answers,
    stdin = '',
  }: Options
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const { default: Command } = await import(`../../commands/${commandId.replaceAll(':', '/')}`);
  // Each test file that loads oclif adds a listener to `process.stdout`. The 11th file in a Jest
  // worker causes a Node warning after the load. Let Node print it before the capture of the output.
  await setImmediate();

  vol.reset();
  vol.fromJSON(
    { 'package.json': '{}', 'app.json': '{}', 'eas.json': JSON.stringify({ build }), ...files },
    projectDir
  );

  // oclif keeps the text from stdin for later commands of the same process.
  delete (globalThis as any).oclif?.stdinCache;

  process.chdir(directory);
  const output = { stdout: '', stderr: '' };
  let exitCode: number | undefined;
  // `utils/json` keeps the redirect of stdout as module state, so each run needs a new copy.
  let newJson!: typeof json;
  jest.isolateModules(() => {
    newJson = jest.requireActual('../../utils/json');
  });
  const evaluateAppConfig = (): any => ({ exp: structuredClone(appConfig(process.env)) });
  const spies = [
    jest.spyOn(graphqlClient, 'createGraphqlClient').mockReturnValue(server.graphqlClient as any),
    jest.spyOn(expoConfig, 'getConfig').mockImplementation(evaluateAppConfig),
    // The real function needs the `expo` package in the project.
    jest
      .spyOn(prebuildConfig, 'getPrebuildConfigAsync')
      .mockImplementation(async () => evaluateAppConfig()),
    jest.spyOn(appleLogin, 'authenticateAsync').mockImplementation(() => apple.authenticateAsync()),
    jest.spyOn(json, 'enableJsonOutput').mockImplementation(newJson.enableJsonOutput),
    jest.spyOn(json, 'printJsonOnlyOutput').mockImplementation(newJson.printJsonOnlyOutput),
    ...(['stdout', 'stderr'] as const).map(stream =>
      jest.spyOn(process[stream], 'write').mockImplementation(chunk => {
        // After `process.exit`, a real process prints nothing.
        if (exitCode === undefined) {
          output[stream] += chunk;
        }
        return true;
      })
    ),
    jest.spyOn(process, 'exit').mockImplementation(code => {
      exitCode ??= Number(code ?? 0);
      throw new Error('process.exit');
    }),
  ];
  // In a terminal, the text is a key press for "Press any key to continue...".
  const newStdin = Object.assign(Readable.from([stdin]), {
    isTTY: !!answers,
    setRawMode: () => {
      // A run has only one key press. Report the second wait for a key as an unexpected prompt.
      if (newStdin.readableEnded) {
        void prompts({ type: 'invisible', name: 'key', message: 'Press any key to continue...' });
      }
    },
  });
  const restoreProperties = [
    replaceProperty(process, 'stdin', newStdin),
    ...(['log', 'warn', 'error'] as const).map(method =>
      replaceProperty(console, method, (...args: unknown[]) => {
        const stream = method === 'log' ? process.stdout : process.stderr;
        stream.write(`${format(...args)}\n`);
      })
    ),
  ];
  let endRun!: () => void;
  const unexpectedPrompt = new Promise<void>(resolve => {
    endRun = resolve;
  });
  const expectPromptsAnswered = answerPrompts(answers ?? [], endRun);

  try {
    await Promise.race([new Command(argv, getMockOclifConfig())._run(), unexpectedPrompt]);
    exitCode ??= Number(process.exitCode ?? 0);
  } catch (error: any) {
    exitCode ??= Number(error.oclif?.exit ?? 1);
  } finally {
    spies.forEach(spy => {
      spy.mockRestore();
    });
    restoreProperties.forEach(restore => {
      restore();
    });
    process.exitCode = undefined;
    process.chdir(projectDir);
  }

  expectPromptsAnswered();
  return {
    stdout: stripVTControlCharacters(output.stdout),
    stderr: stripVTControlCharacters(output.stderr),
    exitCode,
  };
}

/** Replaces a property, also if the command assigns another value to it, as `src/ora.ts` does. */
function replaceProperty<T extends object>(object: T, key: keyof T, value: unknown): () => void {
  const original = Object.getOwnPropertyDescriptor(object, key)!;
  Object.defineProperty(object, key, { configurable: true, get: () => value, set: () => {} });
  return () => {
    Object.defineProperty(object, key, original);
  };
}

function answerPrompts(
  answers: NonNullable<Options['answers']>,
  onUnexpectedPrompt: () => void
): () => void {
  const remainingAnswers = [...answers];
  const unexpectedPrompts: unknown[] = [];
  jest.mocked(prompts).mockImplementation(async question => {
    const { type, name, message, choices, initial } = question as PromptObject;
    const confirmChoices: Choice[] = [
      { title: 'yes', value: true },
      { title: 'no', value: false },
      { title: 'default', value: initial },
    ];
    const [expectedMessage, answer] = remainingAnswers.shift() ?? [];
    const isText = type === 'text' || type === 'password';
    const choice = isText
      ? { value: answer }
      : (type === 'confirm' ? confirmChoices : ((choices as Choice[]) ?? [])).find(
          ({ title }) => stripVTControlCharacters(title).split('\n')[0] === answer
        );
    if (message !== expectedMessage || !choice) {
      unexpectedPrompts.push(message);
      onUnexpectedPrompt();
      // A menu catches an error and asks again. Thus the command stays at this prompt.
      return await new Promise(() => {});
    }
    return { [name as string]: choice.value };
  });
  return () => {
    expect(unexpectedPrompts).toEqual([]);
    expect(remainingAnswers).toEqual([]);
  };
}
