import fs from 'fs-extra';
import path from 'path';
import prompts from 'prompts';

import { FakeAndroidCredentials } from '../../../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
} from '../../../../../credentials/__tests__/fixtures-android';
import { createAppJsonWithAppId } from '../../../../../credentials/__tests__/fixtures-constants';
import { AndroidAppBuildCredentialsFragment } from '../../../../../graphql/generated';

jest.mock('fs');

type RunOptions = Parameters<typeof runEasAsync>[2];

const command = 'credentials:android:keystore:download';
const projectDir = process.cwd();
const defaultPath = path.join(projectDir, '@jester__testApp.jks');
/** The bytes of the keystore in `createBuildCredentials`, in hex. */
const keystoreBytes = '484091113f8a11849339113f';
const sensitiveInformationQuestion =
  'Do you want to display the sensitive information of the Android Keystore?';

const main = createBuildCredentials('Main', { isDefault: true });
const noKeystore = createBuildCredentials('No Keystore', { androidKeystore: null });

/** Creates build credentials with a keystore file that contains `content`. */
function createBuildCredentialsWithContent(
  name: string,
  content: string
): AndroidAppBuildCredentialsFragment {
  const buildCredentials = createBuildCredentials(name);
  buildCredentials.androidKeystore!.keystore = Buffer.from(content).toString('base64');
  return buildCredentials;
}

function createServer(
  buildCredentialsList: AndroidAppBuildCredentialsFragment[],
  previewBuildCredentialsList: AndroidAppBuildCredentialsFragment[] = []
): FakeEasServer {
  return new FakeEasServer(
    new FakeAndroidCredentials({
      'test.com.app': createAppCredentials({
        androidAppBuildCredentialsList: buildCredentialsList,
      }),
      'com.example.preview': createAppCredentials({
        androidAppBuildCredentialsList: previewBuildCredentialsList,
      }),
    })
  );
}

/** The names and the text of the `.jks` files that a directory has after the run. */
function readKeystoreFiles(directory = projectDir): Record<string, string> {
  const names = fs.readdirSync(directory).filter(name => name.endsWith('.jks'));
  return Object.fromEntries(
    names.map(name => [name, fs.readFileSync(path.join(directory, name), 'utf8')])
  );
}

function getMode(filePath: string): number {
  return fs.statSync(filePath).mode & 0o777;
}

describe('eas credentials:android:keystore:download', () => {
  const mainAsJson = {
    projectName: 'testApp',
    applicationIdentifier: 'test.com.app',
    buildCredentials: {
      name: 'Main',
      isDefault: true,
      keystore: {
        type: 'JKS',
        keyAlias: 'Main-alias',
        md5CertificateFingerprint: 'test-md5',
        sha1CertificateFingerprint: 'test-sha1',
        sha256CertificateFingerprint: 'test-sha256',
        updatedAt: '2024-01-01T00:00:00.000Z',
      },
    },
    outputPath: defaultPath,
  };

  it('saves the only keystore in the current directory and prints JSON without secrets', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(command, ['--json'], {
      server: createServer([main]),
      answers: [],
    });
    expect(fs.readFileSync(defaultPath, 'hex')).toBe(keystoreBytes);
    expect(getMode(defaultPath)).toBe(0o600);
    expect(JSON.parse(stdout)).toEqual(mainAsJson);
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(0);
  });

  it('saves the only keystore in the current directory and prints text without secrets', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(command, ['--non-interactive'], {
      server: createServer([main]),
      answers: [],
    });
    expect(fs.readFileSync(defaultPath, 'hex')).toBe(keystoreBytes);
    expect(stdout).toMatch(/Key Alias +Main-alias/);
    expect(stdout).toContain(`Downloaded the keystore of "Main" to ${defaultPath}`);
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(0);
  });

  it.each([['SECRET-KEY-PASSWORD'], [null]])(
    'adds the passwords only to the JSON document with --show-secrets (key password: %s)',
    async keyPassword => {
      const buildCredentials = createBuildCredentials('Main', { isDefault: true });
      buildCredentials.androidKeystore!.keyPassword = keyPassword;
      const { stdout, stderr } = await runEasAsync(command, ['--json', '--show-secrets'], {
        server: createServer([buildCredentials]),
      });
      expect(JSON.parse(stdout)).toEqual({
        ...mainAsJson,
        secrets: { keystorePassword: 'SECRET-KEYSTORE-PASSWORD', keyPassword },
      });
      expect(stderr).not.toContain('SECRET');
    }
  );

  it.each<[string, string[], RunOptions['answers']]>([
    ['in non-interactive mode', ['--non-interactive'], undefined],
    ['in a terminal, without a question', [], []],
  ])('prints the passwords as text with --show-secrets %s', async (_, argv, answers) => {
    const { stdout } = await runEasAsync(command, ['--show-secrets', ...argv], {
      server: createServer([main]),
      answers,
    });
    expect(stdout).toMatch(/Keystore password: +SECRET-KEYSTORE-PASSWORD/);
    expect(stdout).toMatch(/Key password: +SECRET-KEY-PASSWORD/);
    expect(stdout).not.toContain('SECRET+KEYSTORE/');
  });

  it('prints no key password as text when the keystore has none', async () => {
    const buildCredentials = createBuildCredentials('Main');
    buildCredentials.androidKeystore!.keyPassword = null;
    const { stdout } = await runEasAsync(command, ['--show-secrets', '--non-interactive'], {
      server: createServer([buildCredentials]),
    });
    expect(stdout).toMatch(/Keystore password: +SECRET-KEYSTORE-PASSWORD/);
    expect(stdout).not.toMatch(/Key password|null/);
  });

  it('asks for the build credentials and if it can show the passwords in a terminal', async () => {
    const { stdout, exitCode } = await runEasAsync(command, [], {
      server: createServer([createBuildCredentialsWithContent('Another Key', 'another'), main]),
      answers: [
        ['Select build credentials', 'Another Key'],
        [sensitiveInformationQuestion, 'no'],
      ],
    });
    expect(prompts).toHaveBeenCalledWith(
      expect.objectContaining({
        choices: [
          expect.objectContaining({ title: 'Main (Default)' }),
          expect.objectContaining({ title: 'Another Key' }),
        ],
      }),
      expect.anything()
    );
    expect(readKeystoreFiles()).toEqual({ '@jester__testApp.jks': 'another' });
    expect(stdout).toContain(`Downloaded the keystore of "Another Key" to ${defaultPath}`);
    expect(stdout).not.toContain('SECRET');
    expect(exitCode).toBe(0);
  });

  it('saves the named keystore of the app of the build profile', async () => {
    const { stdout } = await runEasAsync(
      command,
      ['Upload Key', '--profile', 'preview', '--json'],
      {
        server: createServer(
          [createBuildCredentialsWithContent('Upload Key', 'production')],
          [
            createBuildCredentialsWithContent('Main', 'preview main'),
            createBuildCredentialsWithContent('Upload Key', 'preview upload'),
          ]
        ),
        build: { production: {}, preview: { env: { APP_ID: 'com.example.preview' } } },
        appConfig: createAppJsonWithAppId,
      }
    );
    expect(readKeystoreFiles()).toEqual({ '@jester__testApp.jks': 'preview upload' });
    expect(JSON.parse(stdout)).toMatchObject({
      applicationIdentifier: 'com.example.preview',
      buildCredentials: { name: 'Upload Key' },
    });
  });

  it.each([
    ['keys/upload.jks', path.join(projectDir, 'keys/upload.jks')],
    ['/downloads/upload.jks', '/downloads/upload.jks'],
  ])('saves the keystore at --output %s', async (output, outputPath) => {
    const { stdout } = await runEasAsync(command, ['--output', output, '--json'], {
      server: createServer([main]),
      files: { 'keys/README': '', '/downloads/README': '' },
    });
    expect(fs.readFileSync(outputPath, 'hex')).toBe(keystoreBytes);
    expect(JSON.parse(stdout).outputPath).toBe(outputPath);
    expect(readKeystoreFiles()).toEqual({});
  });

  it('saves the keystore in the current directory when this is a subdirectory of the project', async () => {
    const { stdout } = await runEasAsync(command, ['--json'], {
      server: createServer([createBuildCredentialsWithContent('Main', 'main')]),
      files: { 'src/index.ts': '', '@jester__testApp.jks': 'other keystore' },
      directory: 'src',
    });
    expect(JSON.parse(stdout).outputPath).toBe(path.join(projectDir, 'src/@jester__testApp.jks'));
    expect(readKeystoreFiles('src')).toEqual({ '@jester__testApp.jks': 'main' });
    expect(readKeystoreFiles()).toEqual({ '@jester__testApp.jks': 'other keystore' });
  });

  it('keeps each older file in its directory with a new name', async () => {
    const { stderr } = await runEasAsync(command, ['--output', 'keys/upload.jks', '--json'], {
      server: createServer([createBuildCredentialsWithContent('Main', 'new')]),
      files: { 'keys/upload.jks': 'older', 'keys/upload_OLD_1.jks': 'oldest' },
    });
    expect(stderr).toContain('Renaming the existing file to upload_OLD_2.jks');
    expect(readKeystoreFiles('keys')).toEqual({
      'upload.jks': 'new',
      'upload_OLD_1.jks': 'oldest',
      'upload_OLD_2.jks': 'older',
    });
    expect(readKeystoreFiles()).toEqual({});
  });

  it('keeps the older file when the disk is full, and a second run saves the keystore', async () => {
    const server = createServer([createBuildCredentialsWithContent('Main', 'new')]);
    jest.spyOn(fs, 'writeFile').mockImplementationOnce(async file => {
      fs.writeFileSync(file as string, 'incomplete');
      throw new Error('ENOSPC: no space left on device, write');
    });
    const { stdout, stderr, exitCode } = await runEasAsync(command, ['--json'], {
      server,
      files: { '@jester__testApp.jks': 'older' },
    });
    expect(stderr).toContain('ENOSPC: no space left on device, write');
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);

    const second = await runEasAsync(command, ['--json'], { server, files: readKeystoreFiles() });
    expect(second.exitCode).toBe(0);
    expect(readKeystoreFiles()).toEqual({
      '@jester__testApp.jks': 'new',
      '@jester__testApp_OLD_1.jks': 'older',
      '@jester__testApp_OLD_2.jks': 'incomplete',
    });
  });

  it('fails and does not rename the directory when --output is a directory', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      command,
      ['--output', 'keys', '--json'],
      { server: createServer([main]), files: { 'keys/README': '' } }
    );
    expect(stderr).toContain('EISDIR: illegal operation on a directory');
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
    expect(fs.readdirSync('keys')).toEqual(['README']);
  });

  it('fails without a success message or passwords when the directory of --output is missing', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      command,
      ['--output', 'missing/upload.jks', '--non-interactive', '--show-secrets'],
      { server: createServer([main]) }
    );
    expect(stderr).toContain('ENOENT: no such file or directory');
    expect(stdout).not.toContain('Downloaded');
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(1);
  });

  it.each<[string, string[], AndroidAppBuildCredentialsFragment[], string]>([
    [
      'the name is missing, the app has 2 build credentials and stdin has text',
      [],
      [createBuildCredentials('Upload Key'), main],
      'test.com.app has more than one set of build credentials. Select one with the NAME argument. Available build credentials: ["Main", "Upload Key"]',
    ],
    [
      'the app has no build credentials',
      [],
      [],
      'test.com.app has no build credentials. If this is not the correct app, select another build profile with --profile.',
    ],
    [
      'the only build credentials have no keystore',
      [],
      [noKeystore],
      'The build credentials "No Keystore" of test.com.app have no keystore. To see the build credentials that have a keystore, run `eas credentials:android --non-interactive --profile PROFILE_NAME`.',
    ],
    ['the name is empty', [''], [main], 'The value of "name" must not be empty.'],
    ['--output is empty', ['--output', ''], [main], 'The value of "output" must not be empty.'],
  ])('fails and saves no file when %s', async (_, argv, buildCredentialsList, message) => {
    const { stdout, stderr, exitCode } = await runEasAsync(command, [...argv, '--json'], {
      server: createServer(buildCredentialsList),
      stdin: 'Upload Key\n',
    });
    expect(stderr).toContain(message);
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
    expect(readKeystoreFiles()).toEqual({});
  });
});

describe('"Download existing keystore" in the Android credentials menu', () => {
  function createMenuAnswers(answers: [string, string][]): [string, string][] {
    return [
      ['What do you want to do?', 'Keystore: Manage everything needed to build your project'],
      ['What do you want to do?', 'Download existing keystore'],
      ...answers,
      ['What do you want to do?', 'Go back'],
      ['What do you want to do?', 'Exit'],
    ];
  }

  it('saves the selected keystore and shows its passwords after a "yes"', async () => {
    const { stdout, exitCode } = await runEasAsync('credentials:android', [], {
      server: createServer([createBuildCredentials('Upload Key'), main]),
      answers: createMenuAnswers([
        ['Select build credentials', 'Main (Default)'],
        [sensitiveInformationQuestion, 'yes'],
      ]),
    });
    expect(fs.readFileSync(defaultPath, 'hex')).toBe(keystoreBytes);
    expect(getMode(defaultPath)).toBe(0o600);
    expect(stdout).toMatch(/Key alias: +Main-alias/);
    expect(stdout).toMatch(/Keystore password: +SECRET-KEYSTORE-PASSWORD/);
    expect(stdout).toMatch(/Key password: +SECRET-KEY-PASSWORD/);
    expect(exitCode).toBe(0);
  });

  it('shows a warning and continues when the build credentials have no keystore', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync('credentials:android', [], {
      server: createServer([noKeystore]),
      answers: createMenuAnswers([]),
    });
    expect(stdout + stderr).toContain(
      'There is no valid Keystore defined for build credentials: No Keystore'
    );
    expect(readKeystoreFiles()).toEqual({});
    expect(exitCode).toBe(0);
  });
});
