// @ts-nocheck
import { RuntimeSettings } from '@expo/build-tools';
import { Android, Ios, Job } from '@expo/eas-build-job';
import templateFile from '@expo/template-file';
import spawn, { SpawnResult } from '@expo/turtle-spawn';
import { mkdirp, pathExists } from 'fs-extra';
import os from 'os';

import config from '../config';
import {
  prepareRuntimeEnvironment,
  prepareRuntimeEnvironmentConfigFiles,
} from '../runtimeEnvironment';

jest.mock('fs-extra');
jest.mock('@expo/template-file');
jest.mock('@expo/turtle-spawn');

const spawnResult: SpawnResult = {
  output: ['stdout'],
  status: 0,
  signal: null,
  stdout: '',
  stderr: '',
};
const ctx = {
  workingdir: '/tmp/workingdir',
  env: {
    ...process.env,
    EAS_BUILD_ID: 'build-id',
  },
  logger: {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    child: jest.fn(),
  },
  job: {} as Job,
};
const builderConfig: Ios.BuilderEnvironment | Android.BuilderEnvironment = {};

describe('prepareRuntimeEnvironment', () => {
  const originalEnvironment = config.env;
  const originalPlatform = process.platform;
  const originalCacheUrls = {
    EAS_NPM_CACHE_URL: process.env.EAS_NPM_CACHE_URL,
    EAS_MAVEN_CACHE_URL: process.env.EAS_MAVEN_CACHE_URL,
  };

  beforeEach(() => {
    jest.mocked(spawn).mockReset();
  });

  afterEach(() => {
    config.env = originalEnvironment;
    restoreEnv('EAS_NPM_CACHE_URL', originalCacheUrls.EAS_NPM_CACHE_URL);
    restoreEnv('EAS_MAVEN_CACHE_URL', originalCacheUrls.EAS_MAVEN_CACHE_URL);
    mockProcessPlatform(originalPlatform);
    jest.restoreAllMocks();
  });

  describe(prepareRuntimeEnvironmentConfigFiles.name, () => {
    beforeEach(() => {
      config.env = 'production';
      process.env.EAS_NPM_CACHE_URL = 'https://npm.example';
      process.env.EAS_MAVEN_CACHE_URL = 'https://maven.example';
    });

    it('does not prepare disabled Linux cache config files', async () => {
      mockProcessPlatform('linux');
      jest.spyOn(RuntimeSettings, 'getNpmCacheUrl').mockReturnValue(null);
      jest.spyOn(RuntimeSettings, 'getMavenCacheUrl').mockReturnValue(null);

      await prepareRuntimeEnvironmentConfigFiles();

      expect(spawn).not.toHaveBeenCalledWith('npm', [
        'config',
        'set',
        'registry',
        'https://npm.example',
      ]);
      expect(templateFile).not.toHaveBeenCalled();
      expect(mkdirp).not.toHaveBeenCalled();
    });

    it('prepares enabled Linux cache config files', async () => {
      mockProcessPlatform('linux');
      jest.spyOn(RuntimeSettings, 'getNpmCacheUrl').mockReturnValue('https://npm.example');
      jest.spyOn(RuntimeSettings, 'getMavenCacheUrl').mockReturnValue('https://maven.example');

      await prepareRuntimeEnvironmentConfigFiles();

      expect(spawn).not.toHaveBeenCalledWith('npm', [
        'config',
        'set',
        'registry',
        'https://npm.example',
      ]);
      expect(templateFile).toHaveBeenCalledWith(
        expect.stringContaining('yarnrc.yml'),
        { URL: 'https://npm.example' },
        expect.stringContaining('.yarnrc.yml')
      );
      expect(templateFile).toHaveBeenCalledWith(
        expect.stringContaining('init.gradle'),
        { URL: 'https://maven.example' },
        expect.stringContaining('init.gradle')
      );
    });
  });

  it.each([
    { name: 'default', flag: undefined, sessionId: undefined, skip: false },
    { name: 'disabled', flag: '1', sessionId: undefined, skip: true },
    { name: 'zero', flag: '0', sessionId: undefined, skip: false },
    { name: 'other value', flag: 'true', sessionId: undefined, skip: false },
    { name: 'session ID only', flag: undefined, sessionId: 'session-id', skip: false },
  ])(
    'skips the CocoaPods proxy only with an explicit flag: $name',
    async ({ flag, sessionId, skip }) => {
      mockProcessPlatform('darwin');
      jest.mocked(spawn).mockResolvedValue(spawnResult);
      const builderEnvironment = {
        env: {
          ...(flag !== undefined ? { EAS_BUILD_DISABLE_COCOAPODS_CACHE_PLUGIN: flag } : {}),
          ...(sessionId ? { DEVICE_RUN_SESSION_ID: sessionId } : {}),
        },
      };

      await prepareRuntimeEnvironment(
        { ...ctx, job: { builderEnvironment } },
        builderEnvironment,
        false /* skipIfTest */
      );

      const proxyInstalls = jest
        .mocked(spawn)
        .mock.calls.filter(
          ([command, args]) =>
            command === 'sudo' &&
            args.some(argument => argument.endsWith('expo-cocoapods-proxy.gem'))
        );
      expect(proxyInstalls).toHaveLength(skip ? 0 : 1);
      expect(spawn).toHaveBeenCalledTimes(skip ? 0 : 1);
    }
  );

  it('queries package-manager versions in parallel before applying tool overrides', async () => {
    mockProcessPlatform('linux');
    const resolveVersion = new Map<string, (value: SpawnResult) => void>();
    const versions = { yarn: '1.22.0', pnpm: '9.0.0', bun: '1.0.0' };
    jest.mocked(spawn).mockImplementation((command, args, options) => {
      if (args[0] === '--version' && !options.env) {
        return new Promise(resolve => resolveVersion.set(command, resolve));
      }
      return Promise.resolve({ ...spawnResult, stdout: versions[command] });
    });

    const preparing = prepareRuntimeEnvironment(ctx, { corepack: true, ...versions }, false);
    expect([...resolveVersion.keys()]).toEqual(['yarn', 'pnpm', 'bun']);
    expect(spawn).not.toHaveBeenCalledWith('corepack', ['enable'], expect.anything());

    resolveVersion.get('pnpm')!({ ...spawnResult, stdout: '9.0.0\n' });
    resolveVersion.get('bun')!({ ...spawnResult, stdout: '1.0.0\n' });
    await Promise.resolve();
    expect(spawn).not.toHaveBeenCalledWith('corepack', ['enable'], expect.anything());
    resolveVersion.get('yarn')!({ ...spawnResult, stdout: '1.22.0\n' });
    await preparing;
    expect(spawnedCommands().slice(3)).toEqual([
      ['corepack', 'enable'],
      ['corepack', 'prepare', 'pnpm@9.0.0', '--activate'],
      ['corepack', 'prepare', 'yarn@1.22.0', '--activate'],
    ]);
  });

  it('enables Corepack without querying unused package-manager versions', async () => {
    mockProcessPlatform('linux');
    jest.mocked(spawn).mockResolvedValue(spawnResult);

    await prepareRuntimeEnvironment(ctx, { corepack: true }, false);

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith('corepack', ['enable'], expect.anything());
  });

  it('installs Node, enables Corepack, then installs package managers', async () => {
    mockProcessPlatform('linux');
    jest.mocked(pathExists).mockResolvedValue(true);
    const pins = { pnpm: '9.15.9', yarn: '1.22.21' };
    jest
      .mocked(spawn)
      .mockImplementation(async command => ({ ...spawnResult, stdout: pins[command] ?? '' }));

    await prepareRuntimeEnvironment(ctx, { node: '22.23.5', corepack: true, ...pins }, false);

    const commands = spawnedCommands().map(command => command.join(' '));
    expect(commands.filter(command => /nvm install|corepack|(pnpm|yarn)@/.test(command))).toEqual([
      expect.stringContaining('nvm install'),
      'corepack enable',
      'npm -g install pnpm@9.15.9',
      'npm -g install yarn@1.22.21',
    ]);
  });

  describe.each([
    ['pnpm', '9.15.9'],
    ['yarn', '1.22.21'],
  ])('%s with Corepack', (manager, version) => {
    const spec = `${manager}@${version}`;
    const install = ['npm', '-g', 'install', spec];
    const activate = ['corepack', 'prepare', spec, '--activate'];
    const check = [manager, '--version'];
    const npmError = new Error('npm install failed');
    const markBuildPhaseHasWarnings = jest.fn();

    beforeEach(() => {
      mockProcessPlatform('linux');
      jest.mocked(pathExists).mockResolvedValue(true);
    });

    it.each([
      { pin: version, required: undefined, expected: [install, activate, check] },
      { pin: undefined, required: manager, expected: [check, install, activate, check] },
      { pin: undefined, required: 'npm', expected: [check, install], warn: true },
      { pin: '', required: undefined, expected: [check, install], warn: true },
      { pin: version, required: manager, expected: [install, check], npmWorks: true },
    ])(
      'reinstalls after a Node request with pin=$pin and required=$required',
      async ({ pin, required, expected, warn, npmWorks }) => {
        const metadata = required && { requiredPackageManager: required };
        const env = { PATH: '/usr/bin' };
        jest.mocked(spawn).mockImplementation(async (cmd, args) => {
          if (cmd === 'npm' && args.includes(spec) && !npmWorks) {
            throw npmError;
          }
          return { ...spawnResult, stdout: version };
        });

        await prepareRuntimeEnvironment(
          { ...ctx, env, metadata, markBuildPhaseHasWarnings },
          { node: '22.23.5', corepack: true, [manager]: pin },
          false
        );

        const calls = jest
          .mocked(spawn)
          .mock.calls.filter(([cmd, args]) => cmd === manager || args.includes(spec));
        expect(calls.map(([cmd, args]) => [cmd, ...args])).toEqual(expected);
        for (const [cmd, args, options] of calls.slice(expected.indexOf(install))) {
          expect(options).toEqual(
            cmd === manager && args[0] === '--version'
              ? { stdio: 'pipe', env, cwd: os.tmpdir() }
              : { env, logger: ctx.logger }
          );
        }
        expect(markBuildPhaseHasWarnings).toHaveBeenCalledTimes(warn ? 1 : 0);
        if (warn) {
          expect(ctx.logger.error).toHaveBeenCalledWith({ err: npmError }, expect.any(String));
        }
      }
    );

    it('skips a matching pin with Corepack disabled', async () => {
      jest.mocked(spawn).mockResolvedValue({ ...spawnResult, stdout: version });
      await prepareRuntimeEnvironment(ctx, { corepack: false, [manager]: version }, false);
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it.each([manager, undefined])(
      'warns when a matching pin cannot be activated with required=%s',
      async required => {
        const error = new Error('Corepack download failed');
        jest.mocked(spawn).mockImplementation(async (_cmd, args) => {
          if (args[0] === 'prepare') {
            throw error;
          }
          return { ...spawnResult, stdout: version };
        });

        await prepareRuntimeEnvironment(
          { ...ctx, metadata: { requiredPackageManager: required }, markBuildPhaseHasWarnings },
          { corepack: true, [manager]: version },
          false
        );

        expect(ctx.logger.warn).toHaveBeenCalledWith({ err: error }, expect.any(String));
        expect(markBuildPhaseHasWarnings).toHaveBeenCalledTimes(1);
      }
    );

    const enable = ['corepack', 'enable'];
    const mismatch = new Error(`Found wrong ${manager} version 0.0.1 (expected ${version})`);
    it.each([
      {
        scenario: 'npm fails without Corepack',
        corepack: false,
        rejected: ['npm'],
        expected: [check, install],
        error: npmError,
      },
      {
        scenario: 'npm installs another version',
        corepack: true,
        rejected: [],
        expected: [check, enable, install, check],
        error: mismatch,
      },
      {
        scenario: 'npm and Corepack fail',
        corepack: true,
        rejected: ['npm', 'corepack prepare'],
        expected: [check, enable, install, activate],
        error: new Error('corepack prepare failed'),
      },
      {
        scenario: 'Corepack activates another version',
        corepack: true,
        rejected: ['npm'],
        expected: [check, enable, install, activate, check],
        error: mismatch,
      },
    ])('fails a required pin when $scenario', async ({ corepack, rejected, expected, error }) => {
      const metadata = { requiredPackageManager: manager };
      jest.mocked(spawn).mockImplementation(async (cmd, args) => {
        const failed = rejected.find(command => `${cmd} ${args[0]}`.startsWith(command));
        if (failed) {
          throw failed === 'npm' ? npmError : new Error(`${failed} failed`);
        }
        return { ...spawnResult, stdout: '0.0.1' };
      });

      const result = prepareRuntimeEnvironment(
        { ...ctx, metadata, markBuildPhaseHasWarnings },
        { corepack, [manager]: version },
        false
      );
      await expect(result).rejects.toMatchObject({
        errorCode: 'EAS_BUILD_SYSTEM_DEPS_INSTALL_ERROR',
      });
      expect(ctx.logger.error).toHaveBeenCalledWith({ err: error }, expect.any(String));
      expect(spawnedCommands()).toEqual(expected);
    });
  });

  it.each([
    { required: undefined, activeVersion: '1.22.22', warnings: 1 },
    { required: 'yarn', activeVersion: '4.14.1', warnings: 0 },
  ])(
    'leaves Yarn $activeVersion active for a Yarn 4 pin with required=$required',
    async ({ required, activeVersion, warnings }) => {
      mockProcessPlatform('linux');
      const markBuildPhaseHasWarnings = jest.fn();
      let version = '1.22.22';
      jest.mocked(spawn).mockImplementation(async (cmd, args) => {
        if (cmd === 'npm') {
          throw new Error('No matching version found for yarn@4.14.1');
        }
        if ([cmd, ...args].join(' ') === 'corepack prepare yarn@4.14.1 --activate') {
          version = '4.14.1';
        }
        return { ...spawnResult, stdout: version };
      });

      await prepareRuntimeEnvironment(
        { ...ctx, metadata: { requiredPackageManager: required }, markBuildPhaseHasWarnings },
        { corepack: true, yarn: '4.14.1' },
        false
      );

      expect(version).toBe(activeVersion);
      expect(markBuildPhaseHasWarnings).toHaveBeenCalledTimes(warnings);
      if (warnings) {
        expect(ctx.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('set "packageManager" in package.json')
        );
      }
    }
  );

  describe('installNode', () => {
    describe('prepareRuntimeEnvironment', () => {
      beforeEach(() => {
        jest.spyOn(RuntimeSettings, 'getNodeJsCacheUrl').mockReturnValue('https://node.example');
        jest.mocked(pathExists).mockResolvedValue(true);

        jest.mocked(spawn).mockImplementation((cmd, _args, opts) => {
          if (cmd === 'bash') {
            return Promise.resolve({
              ...spawnResult,
              stdout:
                'Downloading and installing node v16.20.1...\nNow using node v16.20.1 (npm v8.19.4)\n',
            });
          }
          return Promise.resolve(spawnResult);
        });
        jest.mocked(spawn).mockResolvedValue(spawnResult);
      });

      it('should install the specified version of Node.js', async () => {
        const version = '16.20.1';
        builderConfig.node = version;
        await prepareRuntimeEnvironment(ctx, builderConfig, false);
        expect(spawn).toHaveBeenCalledWith(
          'bash',
          expect.arrayContaining([expect.stringContaining(`nvm install ${version}`)]),
          expect.anything()
        );
      });

      it('handles non-semver version of node', async () => {
        const version = 'v16';
        builderConfig.node = version;
        await prepareRuntimeEnvironment(ctx, builderConfig, false);
        expect(spawn).toHaveBeenCalledWith(
          'bash',
          expect.arrayContaining([expect.stringContaining(`nvm install ${version}`)]),
          expect.anything()
        );
      });

      it.each([
        { pins: {}, probes: ['yarn', 'pnpm'], pnpmVersion: '9.0.0', yarnVersion: '1.22.0' },
        {
          pins: { pnpm: '', yarn: '' },
          probes: ['yarn', 'pnpm'],
          pnpmVersion: '9.0.0',
          yarnVersion: '1.22.0',
        },
        {
          pins: { pnpm: '10.0.0' },
          probes: ['yarn'],
          pnpmVersion: '10.0.0',
          yarnVersion: '1.22.0',
        },
        {
          pins: { pnpm: '10.0.0', yarn: '1.22.22' },
          probes: [],
          pnpmVersion: '10.0.0',
          yarnVersion: '1.22.22',
        },
      ])(
        'resolves package-manager install targets before switching Node with pins $pins',
        async ({ pins, probes, pnpmVersion, yarnVersion }) => {
          mockProcessPlatform('linux');
          const buildContext = {
            ...ctx,
            env: { ...ctx.env },
            markBuildPhaseHasWarnings: jest.fn(),
          };
          jest.mocked(spawn).mockImplementation(async (command, args, options) => {
            if (command === 'bash' && args[1].includes('nvm install')) {
              return { ...spawnResult, stdout: 'Now using node v16.20.1 (npm v8.19.4)' };
            }
            if (command === 'yarn') {
              return { ...spawnResult, stdout: options.env ? yarnVersion : '1.22.0' };
            }
            if (command === 'pnpm') {
              return { ...spawnResult, stdout: options.env ? pnpmVersion : '9.0.0' };
            }
            return spawnResult;
          });

          await prepareRuntimeEnvironment(buildContext, { node: 'v16', ...pins }, false);

          const calls = jest.mocked(spawn).mock.calls;
          const nodeInstallIndex = calls.findIndex(([command]) => command === 'bash');
          expect(calls.slice(0, nodeInstallIndex).map(([command]) => command)).toEqual(probes);
          expect(spawn).not.toHaveBeenCalledWith('bun', ['--version'], expect.anything());
          expect(spawn).toHaveBeenCalledWith(
            'npm',
            ['-g', 'install', `pnpm@${pnpmVersion}`],
            expect.objectContaining({ env: buildContext.env })
          );
          expect(spawn).toHaveBeenCalledWith(
            'npm',
            ['-g', 'install', `yarn@${yarnVersion}`],
            expect.objectContaining({ env: buildContext.env })
          );
        }
      );

      it.each([
        {
          mirror: 'https://node.example',
          failures: 0,
          attempts: ['https://node.example'],
          succeeds: true,
        },
        {
          mirror: 'https://node.example',
          failures: 1,
          attempts: ['https://node.example', undefined],
          succeeds: true,
        },
        {
          mirror: 'https://node.example',
          failures: 2,
          attempts: ['https://node.example', undefined],
          succeeds: false,
        },
        {
          mirror: 'https://private.example',
          failures: 1,
          attempts: ['https://private.example'],
          succeeds: false,
        },
        {
          mirror: 'https://node.example',
          cacheUrl: null,
          failures: 1,
          attempts: ['https://node.example'],
          succeeds: false,
        },
        { mirror: undefined, failures: 1, attempts: [undefined], succeeds: false },
        { mirror: '', failures: 1, attempts: [''], succeeds: false },
      ])(
        'handles Node.js install with mirror=$mirror and failures=$failures',
        async ({ mirror, failures, attempts, succeeds, cacheUrl = 'https://node.example' }) => {
          jest.mocked(RuntimeSettings.getNodeJsCacheUrl).mockReturnValue(cacheUrl);
          const buildContext = {
            ...ctx,
            env: { ...ctx.env, PATH: '/usr/bin', NVM_NODEJS_ORG_MIRROR: mirror },
          };
          const installMirrors: (string | undefined)[] = [];
          jest.mocked(spawn).mockImplementation(async (cmd, args, opts) => {
            if (cmd === 'bash' && args[1].includes('nvm install')) {
              installMirrors.push(opts?.env?.NVM_NODEJS_ORG_MIRROR);
              if (installMirrors.length <= failures) {
                throw new Error('Node.js download failed');
              }
              return { ...spawnResult, stdout: 'Now using node v16.20.1 (npm v8.19.4)' };
            }
            return spawnResult;
          });

          const preparation = prepareRuntimeEnvironment(buildContext, { node: 'v16' }, false);
          if (succeeds) {
            await preparation;
            expect(buildContext.env.PATH).toMatch(
              /\/\.nvm\/versions\/node\/v16\.20\.1\/bin:\/usr\/bin$/
            );
            expect(spawn).toHaveBeenCalledWith(
              'bash',
              ['-c', 'source ~/.nvm/nvm.sh && nvm alias default 16.20.1'],
              expect.anything()
            );
            expect(ctx.logger.error).not.toHaveBeenCalled();
          } else {
            await expect(preparation).rejects.toThrow('Failed to install Node.js.');
            expect(buildContext.env.PATH).toBe('/usr/bin');
          }
          expect(installMirrors).toStrictEqual(attempts);
          expect(buildContext.env.NVM_NODEJS_ORG_MIRROR).toBe(attempts[attempts.length - 1]);
        }
      );

      it('does not retry Node.js installation when setting the default alias fails', async () => {
        const buildContext = {
          ...ctx,
          env: { ...ctx.env, NVM_NODEJS_ORG_MIRROR: 'https://node.example' },
        };
        let installCount = 0;
        jest.mocked(spawn).mockImplementation(async (cmd, args) => {
          if (cmd === 'bash' && args[1].includes('nvm install')) {
            installCount++;
          }
          if (cmd === 'bash' && args[1].includes('nvm alias')) {
            throw new Error('Cannot write default alias');
          }
          return spawnResult;
        });

        await expect(
          prepareRuntimeEnvironment(buildContext, { node: '16.20.1' }, false)
        ).rejects.toThrow('Failed to install Node.js.');
        expect(installCount).toBe(1);
        expect(buildContext.env.NVM_NODEJS_ORG_MIRROR).toBe('https://node.example');
      });

      it('installs Bun when a specified version is different from installed version', async () => {
        let isFirstTimeCheckingBunVersion = true;
        jest.mocked(spawn).mockImplementation((cmd, _args, _opts) => {
          if (cmd === 'bun') {
            const stdout = isFirstTimeCheckingBunVersion ? '1.0.0' : '2.0.0';
            isFirstTimeCheckingBunVersion = false;
            return Promise.resolve({
              ...spawnResult,
              stdout,
            });
          }
          return Promise.resolve(spawnResult);
        });

        await prepareRuntimeEnvironment(ctx, { bun: '2.0.0' }, false);

        expect(spawn).not.toHaveBeenCalledWith('yarn', ['--version'], expect.anything());
        expect(spawn).not.toHaveBeenCalledWith('pnpm', ['--version'], expect.anything());
        expect(spawn).toHaveBeenCalledWith(
          'bun',
          ['--version'],
          expect.objectContaining({ stdio: 'pipe', cwd: expect.any(String) })
        );

        expect(spawn).toHaveBeenCalledWith(
          'curl',
          ['-fsSL', 'https://bun.sh/install', '-o', expect.anything()],
          expect.anything()
        );

        expect(spawn).toHaveBeenCalledWith(
          'bash',
          [expect.anything(), 'bun-v2.0.0'],
          expect.anything()
        );

        expect(spawn).toHaveBeenCalledWith('rm', [expect.anything()], expect.anything());

        expect(spawn).toHaveBeenCalledWith('bun', ['--version'], expect.anything());
      });

      it('does not install Bun when a specified version is the same as the installed version', async () => {
        jest.mocked(spawn).mockImplementation((cmd, _args, _opts) => {
          if (cmd === 'bun') {
            return Promise.resolve({
              ...spawnResult,
              stdout: '2.0.0',
            });
          }
          return Promise.resolve(spawnResult);
        });

        await prepareRuntimeEnvironment(ctx, { bun: '2.0.0' }, false);

        expect(spawn).not.toHaveBeenCalledWith('yarn', ['--version'], expect.anything());
        expect(spawn).not.toHaveBeenCalledWith('pnpm', ['--version'], expect.anything());
        expect(spawn).toHaveBeenCalledWith(
          'bun',
          ['--version'],
          expect.objectContaining({ stdio: 'pipe', cwd: expect.any(String) })
        );

        expect(spawn).not.toHaveBeenCalledWith(
          'curl',
          ['-fsSL', 'https://bun.sh/install', '-o', expect.anything()],
          expect.anything()
        );
      });
    });

    it('should throw an error if installation fails', async () => {
      const version = 'invalid-version';
      builderConfig.node = version;

      jest.mocked(spawn).mockImplementation((cmd, _args, _opts) => {
        if (cmd === 'bash') {
          return Promise.resolve({
            ...spawnResult,
            output: [
              '',
              "Version 'invalid-version' not found - try `nvm ls-remote` to browse available versions.\n",
            ],
            stdout: '',
            stderr:
              "Version 'invalid-version' not found - try `nvm ls-remote` to browse available versions.\n",
            status: 3,
          });
        }
        return Promise.resolve(spawnResult);
      });
      jest.mocked(pathExists).mockResolvedValue(false);
      await expect(prepareRuntimeEnvironment(ctx, builderConfig, false)).rejects.toThrow(
        'Failed to install Node.js'
      );
    });
  });

  describe('installPnpm', () => {
    const pnpmCtx = { ...ctx, metadata: { requiredPackageManager: 'pnpm' } };

    function mockPnpmReinstallFailure(stderr: string): void {
      let hasProbedPreinstalledPnpm = false;
      jest.mocked(spawn).mockImplementation((cmd, args) => {
        if (cmd === 'pnpm' && args[0] === '--version') {
          if (!hasProbedPreinstalledPnpm) {
            hasProbedPreinstalledPnpm = true;
            return Promise.resolve(spawnResult);
          }
          return Promise.reject(
            Object.assign(new Error('pnpm --version exited with non-zero code: 1'), {
              stdout: '',
              stderr,
            })
          );
        }
        return Promise.resolve(spawnResult);
      });
    }

    it('throws the pnpm Node.js version error instead of the generic install error when the reinstalled pnpm cannot run on the build Node.js', async () => {
      mockPnpmReinstallFailure(
        [
          'warn: This version of pnpm requires at least Node.js v22.13',
          'warn: The current version of Node.js is v20.18.0',
          'Error [ERR_UNKNOWN_BUILTIN_MODULE]: No such built-in module: node:sqlite',
        ].join('\n')
      );

      await expect(
        prepareRuntimeEnvironment(pnpmCtx, { pnpm: '11.27.0' }, false)
      ).rejects.toMatchObject({
        errorCode: 'EAS_BUILD_PNPM_UNSUPPORTED_NODE_VERSION_ERROR',
        message: expect.stringContaining(
          'requires Node.js 22.13.0 or newer, but runs Node.js 20.18.0'
        ),
      });
    });

    it('reports a pnpm install failure without the Node.js banner as a generic install error', async () => {
      mockPnpmReinstallFailure('pnpm: command not found');

      await expect(
        prepareRuntimeEnvironment(pnpmCtx, { pnpm: '11.27.0' }, false)
      ).rejects.toMatchObject({ errorCode: 'EAS_BUILD_SYSTEM_DEPS_INSTALL_ERROR' });
    });
  });
});

function spawnedCommands(): string[][] {
  return jest.mocked(spawn).mock.calls.map(([command, args]) => [command, ...args]);
}

function mockProcessPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', {
    configurable: true,
    value: platform,
  });
}

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}
