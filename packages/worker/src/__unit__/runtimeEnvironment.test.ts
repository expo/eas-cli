// @ts-nocheck
import { RuntimeSettings } from '@expo/build-tools';
import { Android, Ios, Job } from '@expo/eas-build-job';
import templateFile from '@expo/template-file';
import spawn, { SpawnResult } from '@expo/turtle-spawn';
import { access, constants, mkdirp, pathExists } from 'fs-extra';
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

  it('queries versions in parallel before installing overrides with Corepack disabled', async () => {
    mockProcessPlatform('linux');
    const resolveVersion = new Map<string, (value: SpawnResult) => void>();
    jest.mocked(spawn).mockImplementation((command, args, options) => {
      if (command === 'pnpm' && options.env) {
        return Promise.resolve({ ...spawnResult, stdout: '9.0.0' });
      }
      if (['yarn', 'pnpm', 'bun'].includes(command) && args[0] === '--version') {
        return new Promise(resolve => resolveVersion.set(command, resolve));
      }
      return Promise.resolve(spawnResult);
    });

    const preparing = prepareRuntimeEnvironment(
      ctx,
      { corepack: false, yarn: '1.22.0', pnpm: '9.0.0', bun: '1.0.0' },
      false
    );
    expect([...resolveVersion.keys()]).toEqual(['yarn', 'pnpm', 'bun']);
    expect(spawn).toHaveBeenCalledTimes(3);

    resolveVersion.get('pnpm')!({ ...spawnResult, stdout: '8.0.0\n' });
    resolveVersion.get('bun')!({ ...spawnResult, stdout: '1.0.0\n' });
    await Promise.resolve();
    expect(spawn).toHaveBeenCalledTimes(3);
    resolveVersion.get('yarn')!({ ...spawnResult, stdout: '1.22.0\n' });
    await preparing;
    expect(spawn).toHaveBeenCalledWith('npm', ['-g', 'install', 'pnpm@9.0.0'], expect.anything());
    expect(spawn).toHaveBeenCalledTimes(5);
  });

  it('enables Corepack without querying unused package-manager versions', async () => {
    mockProcessPlatform('linux');
    jest.mocked(spawn).mockResolvedValue(spawnResult);

    await prepareRuntimeEnvironment(ctx, { corepack: true }, false);

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith('corepack', ['enable'], expect.anything());
  });

  describe('Corepack', () => {
    beforeEach(() => {
      mockProcessPlatform('linux');
      jest.mocked(pathExists).mockResolvedValue(true);
    });

    it.each([
      { node: undefined, local: false, pins: { pnpm: '9.0.0', yarn: '1.22.22' } },
      { node: undefined, local: false, pins: { pnpm: '', yarn: '' } },
      { node: '22', local: true, pins: {} },
      { node: '22', local: true, pins: { pnpm: '', yarn: '' } },
      { node: '22', local: true, pins: { pnpm: '10.28.0', yarn: '1.22.22' } },
      { node: '22', local: true, pins: { yarn: '4.12.0' } },
      { node: '22', local: true, pins: { pnpm: '10.28.0' } },
      { node: '22', local: false, pins: {} },
      { node: '22', local: false, pins: { pnpm: '', yarn: '' } },
      { node: '22', local: false, pins: { pnpm: '10.28.0' } },
      { node: '22', local: false, pins: { pnpm: '10.28.0', yarn: '1.22.21' } },
    ])(
      'sets up $pins with Node $node and Corepack in the selected bin=$local',
      async ({ node, local, pins }) => {
        const buildContext = { ...ctx, env: { PATH: '/usr/bin' } };
        const bin = `${os.homedir()}/.nvm/versions/node/v22.22.0/bin`;
        const image = { pnpm: '9.0.0', yarn: '1.22.22' };
        const calls: string[] = [];
        if (local) {
          jest.mocked(access).mockResolvedValue();
        } else {
          jest
            .mocked(access)
            .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }));
        }
        jest.mocked(spawn).mockImplementation(async (command, args, options) => {
          if (command === 'bash') {
            calls.push(args[1].includes('nvm install') ? 'install Node' : 'alias Node');
            return { ...spawnResult, stdout: 'Now using node v22.22.0' };
          }
          calls.push([command, ...args].join(' '));
          if (command === 'sharp') {
            return { ...spawnResult, stdout: '5.0.0' };
          }
          if (calls.includes('corepack enable')) {
            expect(options.env).toBe(buildContext.env);
            expect(options.env.PATH).toBe(node ? `${bin}:/usr/bin` : '/usr/bin');
          } else if (command === 'pnpm' || command === 'yarn') {
            expect(options.env).toBeUndefined();
          }
          if (['corepack', 'yarn', 'pnpm'].includes(command)) {
            expect(options.cwd).toBe(os.tmpdir());
          }
          return { ...spawnResult, stdout: (options.env && pins[command]) || image[command] || '' };
        });

        await prepareRuntimeEnvironment(buildContext, { node, corepack: true, ...pins }, false);

        const expected: string[] = [];
        if (node) {
          expect(access).toHaveBeenCalledWith(`${bin}/corepack`, constants.X_OK);
          if (!pins.yarn) {
            expected.push('yarn --version');
          }
          if (!pins.pnpm) {
            expected.push('pnpm --version');
          }
          expected.push(
            'install Node',
            'alias Node',
            'sharp --version',
            'npm -g install sharp-cli@5.0.0'
          );
        } else {
          expect(access).not.toHaveBeenCalled();
        }
        expected.push('corepack enable');
        for (const name of ['pnpm', 'yarn']) {
          if (node && !local) {
            expected.push(
              `npm -g install ${name}@${pins[name] || image[name]}`,
              `${name} --version`
            );
          } else if (pins[name]) {
            expected.push(`corepack prepare ${name}@${pins[name]} --activate`, `${name} --version`);
          }
        }
        expect(calls).toEqual(expected);
      }
    );

    it.each([true, false])(
      'only requires the image fallback for npm globals (local Corepack=%s)',
      async local => {
        if (local) {
          jest.mocked(access).mockResolvedValue();
        } else {
          jest
            .mocked(access)
            .mockRejectedValue(Object.assign(new Error('not executable'), { code: 'EACCES' }));
        }
        const error = new Error('pnpm is unavailable');
        jest.mocked(spawn).mockImplementation(async command => {
          if (command === 'pnpm') {
            throw error;
          }
          return { ...spawnResult, stdout: '1.22.22' };
        });
        const preparation = prepareRuntimeEnvironment(
          { ...ctx, env: { PATH: '/usr/bin' } },
          { corepack: true, node: '20.0.0', yarn: '1.22.22' },
          false
        );
        if (local) {
          await preparation;
          expect(spawn).toHaveBeenCalledWith(
            'corepack',
            ['prepare', 'yarn@1.22.22', '--activate'],
            expect.anything()
          );
        } else {
          await expect(preparation).rejects.toBe(error);
        }
        expect(spawn).not.toHaveBeenCalledWith(
          'pnpm',
          ['--version'],
          expect.objectContaining({ env: expect.anything() })
        );
      }
    );

    it('propagates a missing Corepack error before installing any package manager', async () => {
      const error = new Error('spawn corepack ENOENT');
      jest.mocked(spawn).mockRejectedValue(error);
      await expect(
        prepareRuntimeEnvironment(ctx, { corepack: true, pnpm: '9.0.0' }, false)
      ).rejects.toBe(error);
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn).toHaveBeenCalledWith('corepack', ['enable'], expect.anything());
    });

    it.each([
      { manager: 'pnpm', required: 'pnpm' },
      { manager: 'yarn', required: 'yarn' },
      { manager: 'pnpm', required: 'yarn' },
      { manager: 'yarn', required: undefined },
    ])(
      'handles a failed $manager activation with primary $required',
      async ({ manager, required }) => {
        const buildContext = {
          ...ctx,
          metadata: required ? { requiredPackageManager: required } : undefined,
          markBuildPhaseHasWarnings: jest.fn(),
        };
        jest
          .mocked(spawn)
          .mockResolvedValueOnce(spawnResult)
          .mockRejectedValueOnce(new Error('Activation failed'));

        const preparation = prepareRuntimeEnvironment(
          buildContext,
          { corepack: true, [manager]: '1.2.3' },
          false
        );
        if (manager === required) {
          await expect(preparation).rejects.toMatchObject({
            errorCode: 'EAS_BUILD_SYSTEM_DEPS_INSTALL_ERROR',
            message: expect.stringContaining(`Failed to install ${manager}.`),
          });
          expect(buildContext.markBuildPhaseHasWarnings).not.toHaveBeenCalled();
        } else {
          await preparation;
          expect(buildContext.markBuildPhaseHasWarnings).toHaveBeenCalledTimes(1);
          expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringContaining(`${manager}@1.2.3`));
        }
        expect(spawn).toHaveBeenCalledTimes(2);
        expect(spawn).toHaveBeenLastCalledWith(
          'corepack',
          ['prepare', `${manager}@1.2.3`, '--activate'],
          expect.anything()
        );
      }
    );

    it.each([undefined, '22'])(
      'fails when a shadowing Yarn reports the wrong version (Node %s)',
      async node => {
        jest
          .mocked(access)
          .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }));
        jest.mocked(spawn).mockResolvedValue({ ...spawnResult, stdout: '1.22.22' });
        await expect(
          prepareRuntimeEnvironment(
            { ...ctx, env: { PATH: '/usr/bin' }, metadata: { requiredPackageManager: 'yarn' } },
            { corepack: true, node, yarn: '4.12.0' },
            false
          )
        ).rejects.toThrow('Failed to install yarn.');
      }
    );
  });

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

      it.each([false, true])('installs a different Bun version (corepack=%s)', async corepack => {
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

        await prepareRuntimeEnvironment(ctx, { corepack, bun: '2.0.0' }, false);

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

      it.each([false, true])('skips an equal Bun version (corepack=%s)', async corepack => {
        jest.mocked(spawn).mockImplementation((cmd, _args, _opts) => {
          if (cmd === 'bun') {
            return Promise.resolve({
              ...spawnResult,
              stdout: '2.0.0',
            });
          }
          return Promise.resolve(spawnResult);
        });

        await prepareRuntimeEnvironment(ctx, { corepack, bun: '2.0.0' }, false);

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
      jest.mocked(spawn).mockImplementation((cmd, args, options) => {
        if (cmd === 'pnpm' && args[0] === '--version') {
          if (!options.env) {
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

    it.each([false, true])('detects pnpm Node errors (corepack=%s)', async corepack => {
      mockPnpmReinstallFailure(
        [
          'warn: This version of pnpm requires at least Node.js v22.13',
          'warn: The current version of Node.js is v20.18.0',
          'Error [ERR_UNKNOWN_BUILTIN_MODULE]: No such built-in module: node:sqlite',
        ].join('\n')
      );

      await expect(
        prepareRuntimeEnvironment(pnpmCtx, { corepack, pnpm: '11.27.0' }, false)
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
