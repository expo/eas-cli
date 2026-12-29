// @ts-nocheck
import { RuntimeSettings } from '@expo/build-tools';
import { Android, Ios, Job } from '@expo/eas-build-job';
import templateFile from '@expo/template-file';
import spawn, { SpawnResult } from '@expo/turtle-spawn';
import { access, constants, mkdirp, pathExists, readJson } from 'fs-extra';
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
    jest.mocked(spawn).mockImplementation((command, args) => {
      if (['yarn', 'pnpm', 'bun'].includes(command) && args[0] === '--version') {
        return new Promise(resolve => resolveVersion.set(command, resolve));
      }
      return Promise.resolve(spawnResult);
    });

    const preparing = prepareRuntimeEnvironment(
      ctx,
      { corepack: true, yarn: '1.22.0', pnpm: '9.0.0', bun: '1.0.0' },
      false
    );
    expect([...resolveVersion.keys()]).toEqual(['yarn', 'pnpm', 'bun']);
    expect(spawn).not.toHaveBeenCalledWith('corepack', ['enable'], expect.anything());

    resolveVersion.get('pnpm')!({ ...spawnResult, stdout: '9.0.0\n' });
    resolveVersion.get('bun')!({ ...spawnResult, stdout: '1.0.0\n' });
    await Promise.resolve();
    expect(spawn).not.toHaveBeenCalledWith('corepack', ['enable'], expect.anything());
    resolveVersion.get('yarn')!({ ...spawnResult, stdout: '1.22.0\n' });
    await preparing;
    expect(spawn).toHaveBeenCalledWith('corepack', ['enable'], expect.anything());
    expect(spawn).toHaveBeenCalledTimes(4);
  });

  it('enables Corepack without querying unused package-manager versions', async () => {
    mockProcessPlatform('linux');
    jest.mocked(spawn).mockResolvedValue(spawnResult);

    await prepareRuntimeEnvironment(ctx, { corepack: true }, false);

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith('corepack', ['enable'], expect.anything());
  });

  describe('Corepack', () => {
    const image = { pnpm: '11.28.13', yarn: '1.22.22' };
    const pins = { pnpm: '10.28.0', yarn: '1.22.21' };
    const pnpm = { bin: { pnpm: 'bin/pnpm.mjs', pnpx: 'bin/pnpx.mjs' } };
    const yarn = { bin: { yarn: 'bin/yarn.js', yarnpkg: 'bin/yarn.js' } };
    const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
    const nodeSetup = [
      'nvm install',
      'nvm alias',
      'sharp --version',
      'npm -g install sharp-cli@5.0.0',
    ];
    const probes = ['yarn --version', 'pnpm --version'];
    const enable = 'corepack enable';
    const npmPnpm = ['npm -g install pnpm@10.28.0', 'pnpm --version'];
    const npmYarn = ['npm -g install yarn@1.22.21', 'yarn --version'];
    const fallbackPnpm = ['npm -g install pnpm@11.28.13', 'pnpm --version'];
    const fallbackYarn = ['npm -g install yarn@1.22.22', 'yarn --version'];
    const preparePnpm = ['corepack prepare pnpm@10.28.0 --activate', 'pnpm --version'];
    const prepareYarn = ['corepack prepare yarn@1.22.21 --activate', 'yarn --version'];

    beforeEach(() => {
      mockProcessPlatform('linux');
      jest.mocked(access).mockResolvedValue();
      jest.mocked(pathExists).mockResolvedValue(true);
      jest.mocked(readJson).mockRejectedValue(missing);
    });

    function commands(): string[] {
      return jest
        .mocked(spawn)
        .mock.calls.map(([command, args]) =>
          command === 'bash'
            ? args[1].match(/nvm (install|alias)/)?.[0]
            : [command, ...args].join(' ')
        );
    }

    it.each([
      {
        name: 'different pins without a Node override',
        config: pins,
        expected: [...probes, enable, ...npmPnpm, ...npmYarn],
      },
      {
        name: 'equal pins without a Node override',
        config: image,
        expected: [...probes, enable],
      },
      {
        name: 'the image Node with both npm packages and no links',
        config: { node: '22.23.5' },
        installed: { pnpm, yarn },
        expected: [...probes, ...nodeSetup, enable, ...fallbackPnpm, ...fallbackYarn],
      },
      {
        name: 'both pinned npm packages',
        config: { node: '22', ...pins },
        installed: { pnpm, yarn },
        expected: [...nodeSetup, enable, ...npmPnpm, ...npmYarn],
      },
      {
        name: 'a fresh Node without pins',
        config: { node: '20.19.4' },
        expected: [...probes, ...nodeSetup, enable],
      },
      {
        name: 'preexisting shims without npm packages',
        config: { node: '22', ...pins },
        shims: true,
        expected: [...nodeSetup, enable, ...preparePnpm, ...prepareYarn],
      },
      {
        name: 'two pins with shims for both managers but only Yarn installed by npm',
        config: { node: '22', ...pins },
        installed: { yarn },
        shims: true,
        expected: [...nodeSetup, enable, ...preparePnpm, ...npmYarn],
      },
      {
        name: 'modern Yarn pinned with Yarn installed by npm on the selected Node',
        config: { node: '22', yarn: '4.9.2' },
        installed: { yarn },
        expected: [
          'pnpm --version',
          ...nodeSetup,
          enable,
          'npm -g install yarn@4.9.2',
          'yarn --version',
        ],
      },
      {
        name: 'only pnpm installed and modern Yarn pinned',
        config: { node: '22', yarn: '4.12.0' },
        installed: { pnpm },
        expected: [
          'pnpm --version',
          ...nodeSetup,
          enable,
          ...fallbackPnpm,
          'corepack prepare yarn@4.12.0 --activate',
          'yarn --version',
        ],
      },
      {
        name: 'only Yarn installed and pnpm pinned to the image version',
        config: { node: '22', pnpm: image.pnpm },
        installed: { yarn },
        expected: [
          'yarn --version',
          ...nodeSetup,
          enable,
          'corepack prepare pnpm@11.28.13 --activate',
          'pnpm --version',
          ...fallbackYarn,
        ],
      },
      {
        name: 'a pinned npm package and an unpinned shim',
        config: { node: '22', pnpm: pins.pnpm, yarn: '' },
        installed: { pnpm },
        expected: ['yarn --version', ...nodeSetup, enable, ...npmPnpm],
      },
      {
        name: 'installed packages missing pnpx and yarnpkg',
        config: { node: '22', ...pins },
        installed: { pnpm: { bin: { pnpm: 'pnpm.js' } }, yarn: { bin: { yarn: 'yarn.js' } } },
        expected: [...nodeSetup, enable, ...preparePnpm, ...prepareYarn],
      },
      {
        name: 'Corepack in a lower priority bin',
        config: { node: '25.0.0', pnpm: pins.pnpm },
        split: true,
        expected: ['yarn --version', ...nodeSetup, enable, ...npmPnpm, ...fallbackYarn],
      },
      {
        name: 'Corepack disabled',
        config: { corepack: false, node: '22', ...pins },
        expected: [...nodeSetup, ...npmPnpm, ...npmYarn],
      },
    ])(
      'runs the expected commands for $name',
      async ({ config, installed = {}, shims, split, expected }) => {
        const version = config.node === '22' ? '22.23.5' : config.node;
        const prefix = `${os.homedir()}/.nvm/versions/node/v${version}`;
        const env = { PATH: '/usr/bin' };
        const markBuildPhaseHasWarnings = jest.fn();
        if (split) {
          jest.mocked(access).mockRejectedValue(missing);
        }
        jest
          .mocked(pathExists)
          .mockImplementation(async file => file === `${prefix}/bin/node` || !!shims);
        jest.mocked(readJson).mockImplementation(async file => {
          const manager = Object.keys(installed).find(
            name => file === `${prefix}/lib/node_modules/${name}/package.json`
          );
          if (!manager) {
            throw missing;
          }
          return installed[manager];
        });
        jest.mocked(spawn).mockImplementation(async (command, args, options) => {
          if (command === 'bash') {
            return { ...spawnResult, stdout: `Now using node v${version}` };
          }
          const stdout = (options.env && config[command]) || image[command] || '';
          return { ...spawnResult, stdout: command === 'sharp' ? '5.0.0' : stdout };
        });

        await prepareRuntimeEnvironment(
          { ...ctx, env, markBuildPhaseHasWarnings },
          { corepack: true, ...config },
          false
        );

        expect(commands()).toEqual(expected);
        expect(markBuildPhaseHasWarnings).not.toHaveBeenCalled();
        expect(env.PATH).toBe(version ? `${prefix}/bin:/usr/bin` : '/usr/bin');
        if (version && config.corepack !== false) {
          expect(access).toHaveBeenCalledWith(`${prefix}/bin/corepack`, constants.X_OK);
        } else {
          expect(access).not.toHaveBeenCalled();
        }
        if (!version || split || config.corepack === false) {
          expect(readJson).not.toHaveBeenCalled();
        }
        const probeCount = expected.findIndex(command => !probes.includes(command));
        for (const [index, [command, , options]] of jest.mocked(spawn).mock.calls.entries()) {
          if (['corepack', 'pnpm', 'yarn'].includes(command)) {
            expect(options.cwd).toBe(os.tmpdir());
          }
          if (['pnpm', 'yarn', 'npm', 'corepack'].includes(command)) {
            expect(options.env).toBe(index < probeCount ? undefined : env);
          }
        }
      }
    );

    it.each([undefined, '22'])(
      'propagates probe errors before any mutation (Node %s)',
      async node => {
        const error = new Error('pnpm is unavailable');
        jest.mocked(spawn).mockResolvedValueOnce(spawnResult).mockRejectedValueOnce(error);
        const config = node ? { node } : pins;
        await expect(
          prepareRuntimeEnvironment(ctx, { corepack: true, ...config }, false)
        ).rejects.toBe(error);
        expect(commands()).toEqual(probes);
      }
    );

    describe.each([
      ['unreadable', Object.assign(new Error('permission denied'), { code: 'EACCES' })],
      ['malformed', new SyntaxError('Invalid JSON')],
    ])('%s pnpm metadata', (_, error) => {
      const markBuildPhaseHasWarnings = jest.fn();

      function prepareAsync(requiredPackageManager: string): Promise<void> {
        jest.mocked(readJson).mockRejectedValueOnce(error);
        jest.mocked(spawn).mockImplementation(async command => ({
          ...spawnResult,
          stdout: command === 'sharp' ? '5.0.0' : (pins[command] ?? ''),
        }));
        return prepareRuntimeEnvironment(
          {
            ...ctx,
            env: { PATH: '/usr/bin' },
            metadata: { requiredPackageManager },
            markBuildPhaseHasWarnings,
          },
          { corepack: true, node: '22.23.5', ...pins },
          false
        );
      }

      it('reports an install failure when pnpm is required', async () => {
        await expect(prepareAsync('pnpm')).rejects.toMatchObject({
          errorCode: 'EAS_BUILD_SYSTEM_DEPS_INSTALL_ERROR',
          message: expect.stringContaining('Failed to install pnpm.'),
        });
        expect(ctx.logger.error).toHaveBeenCalledWith({ err: error }, expect.any(String));
        expect(markBuildPhaseHasWarnings).not.toHaveBeenCalled();
        expect(commands()).toEqual([...nodeSetup, enable]);
      });

      it('warns and continues with Yarn when pnpm is secondary', async () => {
        await prepareAsync('yarn');
        expect(ctx.logger.error).toHaveBeenCalledWith({ err: error }, expect.any(String));
        expect(markBuildPhaseHasWarnings).toHaveBeenCalledTimes(1);
        expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringContaining(`pnpm@${pins.pnpm}`));
        expect(commands()).toEqual([...nodeSetup, enable, ...prepareYarn]);
      });
    });

    it('propagates a missing Corepack error before installing any package manager', async () => {
      const error = new Error('spawn corepack ENOENT');
      jest.mocked(spawn).mockResolvedValueOnce(spawnResult).mockRejectedValueOnce(error);
      await expect(
        prepareRuntimeEnvironment(ctx, { corepack: true, pnpm: pins.pnpm }, false)
      ).rejects.toBe(error);
      expect(commands()).toEqual(['pnpm --version', enable]);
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
          env: { PATH: '/usr/bin' },
          metadata: { requiredPackageManager: required },
          markBuildPhaseHasWarnings: jest.fn(),
        };
        const error = new Error('Activation failed');
        jest.mocked(spawn).mockImplementation(async (command, args) => {
          if (command === 'corepack' && args[0] === 'prepare') {
            throw error;
          }
          return spawnResult;
        });

        const preparation = prepareRuntimeEnvironment(
          buildContext,
          { corepack: true, node: '22.23.5', [manager]: '1.2.3' },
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
        expect(ctx.logger.error).toHaveBeenCalledWith({ err: error }, expect.any(String));
        expect(spawn).toHaveBeenLastCalledWith(
          'corepack',
          ['prepare', `${manager}@1.2.3`, '--activate'],
          expect.anything()
        );
      }
    );

    it.each([
      { manager: 'pnpm', node: '22.23.5', version: '10.28.0', install: preparePnpm[0] },
      {
        manager: 'yarn',
        node: undefined,
        version: '4.12.0',
        install: 'npm -g install yarn@4.12.0',
      },
    ])(
      'fails exact verification of $manager after $install',
      async ({ manager, node, version, install }) => {
        jest.mocked(spawn).mockResolvedValue({ ...spawnResult, stdout: image[manager] });
        await expect(
          prepareRuntimeEnvironment(
            { ...ctx, env: { PATH: '/usr/bin' }, metadata: { requiredPackageManager: manager } },
            { corepack: true, node, [manager]: version },
            false
          )
        ).rejects.toThrow(`Failed to install ${manager}.`);
        expect(commands().slice(-2)).toEqual([install, `${manager} --version`]);
        expect(ctx.logger.error).toHaveBeenCalledWith(
          {
            err: new Error(
              `Found wrong ${manager} version ${image[manager]} (expected ${version})`
            ),
          },
          expect.any(String)
        );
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

  describe('pnpm installation errors', () => {
    const pnpmCtx = { ...ctx, metadata: { requiredPackageManager: 'pnpm' } };

    function mockPnpmReinstallFailure(stderr: string): void {
      jest.mocked(spawn).mockImplementation((cmd, args, options) => {
        if (cmd === 'pnpm' && args[0] === '--version' && options.env) {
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
      expect(spawn).toHaveBeenCalledWith(
        'npm',
        ['-g', 'install', 'pnpm@11.27.0'],
        expect.anything()
      );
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
