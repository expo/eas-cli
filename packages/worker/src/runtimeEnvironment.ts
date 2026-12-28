import {
  BuildContext,
  RuntimeSettings,
  detectPnpmUnsupportedNodeVersionError,
} from '@expo/build-tools';
import { Env, Job, errors } from '@expo/eas-build-job';
import templateFile from '@expo/template-file';
import spawn from '@expo/turtle-spawn';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

import config from './config';

class SystemDepsInstallError extends errors.UserError {
  constructor(dependency: string) {
    super(
      'EAS_BUILD_SYSTEM_DEPS_INSTALL_ERROR',
      `Failed to install ${dependency}. Make sure you specified the correct version in eas.json.`
    );
  }
}

export async function prepareXcodeBuildEnvAsync(env: Env): Promise<void> {
  try {
    const { stdout } = await spawn('xcodebuild', ['-version'], { env, stdio: 'pipe' });
    if (stdout.includes('Xcode 26.0')) {
      env.DELIVER_ALTOOL_ADDITIONAL_UPLOAD_PARAMETERS ??= '--use-old-altool';
    }
  } catch {
    // Best effort: workers without Xcode must still run jobs.
  }
}

export async function prepareRuntimeEnvironmentConfigFiles(): Promise<void> {
  if (config.env === 'development' || config.env === 'test') {
    return;
  }

  const npmCacheUrl = RuntimeSettings.getNpmCacheUrl();
  const mavenCacheUrl = RuntimeSettings.getMavenCacheUrl();

  if (npmCacheUrl) {
    // create ~/.yarnrc.yml
    await templateFile(
      path.join(__dirname, '../src/templates/yarnrc.yml'),
      {
        URL: npmCacheUrl,
      },
      path.join(os.homedir(), '.yarnrc.yml')
    );
  }

  if (mavenCacheUrl) {
    await fs.mkdirp(path.join(os.homedir(), '.gradle'));
    await templateFile(
      path.join(__dirname, '../src/templates/init.gradle'),
      {
        URL: mavenCacheUrl,
      },
      path.join(os.homedir(), '.gradle/init.gradle')
    );
  }
}

// At this step we don't yet have the code downloaded, so `packageManager` defaults to `yarn`
// and so should not be used for any logic
type PreDownloadBuildContext = Omit<BuildContext<Job>, 'packageManager'>;

export async function prepareRuntimeEnvironment(
  ctx: PreDownloadBuildContext,
  builderConfig: Job['builderEnvironment'],
  skipIfTest = true
): Promise<void> {
  if (skipIfTest && (config.env === 'development' || config.env === 'test')) {
    ctx.logger.warn(
      'Runtime environment customizations are disabled in local and test environments'
    );
    return;
  }

  if (
    process.platform === 'darwin' &&
    builderConfig?.env?.EAS_BUILD_DISABLE_COCOAPODS_CACHE_PLUGIN !== '1'
  ) {
    await installCocoapodsCachePlugin();
  }

  if (!builderConfig) {
    return;
  }

  const { corepack, node, pnpm, yarn } = builderConfig;
  const [npmVersions, bunVersion] = await Promise.all([
    resolveNpmInstallVersionsAsync(builderConfig),
    resolvePackageManagerInstallVersionIfNeeded('bun', builderConfig.bun),
  ]);

  const installedNode = node ? await installNode(ctx, node) : undefined;
  if (installedNode) {
    await installSharpCli(ctx, installedNode.version);
  }
  let useCorepackShims = false;
  if (corepack) {
    ctx.logger.info(`Enabling corepack`);
    await spawn('corepack', ['enable'], { logger: ctx.logger, env: ctx.env, cwd: os.tmpdir() });

    // Corepack writes shims beside its executable. If it comes from another bin,
    // npm globals in the selected Node bin still take precedence without colliding.
    useCorepackShims =
      !installedNode ||
      (await fs.access(path.join(installedNode.binDir, 'corepack'), fs.constants.X_OK).then(
        () => true,
        () => false
      ));
  }

  // Even a pin matching the image needs activation once shims replace the image defaults.
  const versions = useCorepackShims
    ? { pnpm: pnpm || undefined, yarn: yarn || undefined }
    : npmVersions;
  if ('error' in versions) {
    throw versions.error;
  }
  if (versions.pnpm !== undefined) {
    await installPnpm(ctx, versions.pnpm, useCorepackShims);
  }
  if (versions.yarn !== undefined) {
    await installYarn(ctx, versions.yarn, useCorepackShims);
  }
  if (bunVersion !== undefined) {
    await installBun(ctx, bunVersion);
  }
  if ('ndk' in builderConfig && builderConfig.ndk) {
    await installNdk(ctx, builderConfig.ndk);
  }
  if ('bundler' in builderConfig && builderConfig.bundler) {
    await installBundler(ctx, builderConfig.bundler);
  }
  if ('fastlane' in builderConfig && builderConfig.fastlane) {
    await installFastlane(ctx, builderConfig.fastlane);
  }
  if ('cocoapods' in builderConfig && builderConfig.cocoapods) {
    await installCocoapods(ctx, builderConfig.cocoapods);
  }
}

async function resolveNpmInstallVersionsAsync({
  corepack,
  node,
  yarn,
  pnpm,
}: NonNullable<Job['builderEnvironment']>) {
  if (corepack && !node) {
    return {};
  }

  // Capture image fallbacks before switching Node. A failed probe only matters
  // if we end up installing npm globals instead of using Corepack shims.
  const reinstallForNode = Boolean(node);
  const probes = [
    resolvePackageManagerInstallVersionIfNeeded('yarn', yarn, reinstallForNode),
    resolvePackageManagerInstallVersionIfNeeded('pnpm', pnpm, reinstallForNode),
  ];
  try {
    const [yarnVersion, pnpmVersion] = await Promise.all(probes);
    return { yarn: yarnVersion, pnpm: pnpmVersion };
  } catch (error) {
    if (!corepack) {
      throw error;
    }
    // Don't replace the other executable while its probe is still running.
    await Promise.allSettled(probes);
    return { error };
  }
}

async function resolvePackageManagerInstallVersionIfNeeded(
  command: string,
  requestedVersion: string | undefined,
  reinstallForNode = false
): Promise<string | undefined> {
  if (reinstallForNode && requestedVersion) {
    return requestedVersion;
  }
  if (!reinstallForNode && !requestedVersion) {
    return undefined;
  }

  const { stdout } = await spawn(command, ['--version'], { stdio: 'pipe', cwd: os.tmpdir() });
  const installedVersion = stdout.trim();
  if (reinstallForNode) {
    return installedVersion;
  }
  return installedVersion === requestedVersion ? undefined : requestedVersion;
}

async function installNode(
  ctx: PreDownloadBuildContext,
  version: string
): Promise<{ version: string; binDir: string }> {
  let sanitizedVersion = version.startsWith('v') ? version.slice(1) : version;
  try {
    ctx.logger.info(`Installing node v${sanitizedVersion}`);
    const installAsync = async () => {
      return await spawn('bash', ['-c', `source ~/.nvm/nvm.sh && nvm install ${version}`], {
        logger: ctx.logger,
        env: ctx.env,
      });
    };
    let result;
    try {
      result = await installAsync();
    } catch (err) {
      const mirror = ctx.env.NVM_NODEJS_ORG_MIRROR;
      // Only bypass the internal mirror enabled by the runtime settings.
      if (!mirror || mirror !== RuntimeSettings.getNodeJsCacheUrl()) {
        throw err;
      }

      ctx.logger.warn(
        { err },
        'Failed to install Node.js using the worker mirror. Removing NVM_NODEJS_ORG_MIRROR from the build environment for the rest of this build and retrying with the default download source.'
      );
      // Keep the failed mirror disabled for the rest of this build.
      delete ctx.env.NVM_NODEJS_ORG_MIRROR;
      result = await installAsync();
    }

    const { stdout } = result;
    sanitizedVersion = stdout.match(/Now using node v(\d+\.\d+\.\d+)/)?.[1] ?? sanitizedVersion;
    await spawn('bash', ['-c', `source ~/.nvm/nvm.sh && nvm alias default ${sanitizedVersion}`], {
      logger: ctx.logger,
      env: ctx.env,
    });
    const binDir = `${os.homedir()}/.nvm/versions/node/v${sanitizedVersion}/bin`;
    ctx.env.PATH = `${binDir}:${ctx.env.PATH}`;
    const nodeBinPath = `${binDir}/node`;
    if (!(await fs.pathExists(nodeBinPath))) {
      throw new Error(`node executable was not found in ${nodeBinPath}`);
    }
    return { version: sanitizedVersion, binDir };
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install Node.js v${version}\n`);
    throw new SystemDepsInstallError('Node.js');
  }
}

async function installBundler(ctx: PreDownloadBuildContext, version: string): Promise<void> {
  try {
    ctx.logger.info(`Installing bundler ${version}`);
    await spawn(
      'sudo',
      ['-E', 'gem', 'install', '--no-document', '--quiet', 'bundler', '-v', version],
      {
        logger: ctx.logger,
        env: ctx.env,
      }
    );
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install bundler ${version}\n`);
    throw new SystemDepsInstallError('bundler');
  }
}

async function installBun(ctx: PreDownloadBuildContext, versionToInstall: string): Promise<void> {
  try {
    ctx.logger.info(`Installing bun@${versionToInstall}`);

    const bunInstallScriptPath = path.join(os.tmpdir(), `install-bun-${uuidv4()}.sh`);

    await spawn('curl', ['-fsSL', 'https://bun.sh/install', '-o', bunInstallScriptPath], {
      logger: ctx.logger,
      env: ctx.env,
    });

    await spawn('bash', [bunInstallScriptPath, `bun-v${versionToInstall}`], {
      logger: ctx.logger,
      env: ctx.env,
    });

    await spawn('rm', [bunInstallScriptPath], {
      logger: ctx.logger,
      env: ctx.env,
    });

    const currentBunVersion = (
      await spawn('bun', ['--version'], { stdio: 'pipe', env: ctx.env, cwd: os.tmpdir() })
    ).stdout.trim();
    if (currentBunVersion !== versionToInstall) {
      throw new Error(
        `Found wrong bun version ${currentBunVersion} (expected ${versionToInstall})`
      );
    }
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install Bun ${versionToInstall}\n`);
    if (ctx.metadata?.requiredPackageManager === 'bun') {
      throw new SystemDepsInstallError('bun');
    } else {
      ctx.markBuildPhaseHasWarnings();
      ctx.logger.warn(
        `Failed to install bun@${versionToInstall}. Continuing because Bun is not the primary package manager for this project.`
      );
    }
  }
}

async function installAndVerifyPackageManagerAsync(
  ctx: PreDownloadBuildContext,
  name: 'pnpm' | 'yarn',
  version: string,
  corepack: boolean
): Promise<void> {
  const spec = `${name}@${version}`;
  ctx.logger.info(`Installing ${spec}`);
  const options = { logger: ctx.logger, env: ctx.env };
  if (corepack) {
    await spawn('corepack', ['prepare', spec, '--activate'], { ...options, cwd: os.tmpdir() });
  } else {
    await spawn('npm', ['-g', 'install', spec], options);
  }
  const { stdout } = await spawn(name, ['--version'], {
    stdio: 'pipe',
    env: ctx.env,
    cwd: os.tmpdir(),
  });
  const currentVersion = stdout.trim();
  if (currentVersion !== version) {
    throw new Error(`Found wrong ${name} version ${currentVersion} (expected ${version})`);
  }
}

async function installPnpm(
  ctx: PreDownloadBuildContext,
  versionToInstall: string,
  corepack: boolean
): Promise<void> {
  try {
    await installAndVerifyPackageManagerAsync(ctx, 'pnpm', versionToInstall, corepack);
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install pnpm ${versionToInstall}\n`);
    if (ctx.metadata?.requiredPackageManager === 'pnpm') {
      const output = [err.stdout, err.stderr].filter(Boolean).join('\n');
      throw detectPnpmUnsupportedNodeVersionError(output) ?? new SystemDepsInstallError('pnpm');
    } else {
      ctx.markBuildPhaseHasWarnings();
      ctx.logger.warn(
        `Failed to install pnpm@${versionToInstall}. Continuing because pnpm is not the primary package manager for this project.`
      );
    }
  }
}

async function installYarn(
  ctx: PreDownloadBuildContext,
  versionToInstall: string,
  corepack: boolean
): Promise<void> {
  try {
    await installAndVerifyPackageManagerAsync(ctx, 'yarn', versionToInstall, corepack);
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install Yarn ${versionToInstall}\n`);
    if (ctx.metadata?.requiredPackageManager === 'yarn') {
      throw new SystemDepsInstallError('yarn');
    } else {
      ctx.markBuildPhaseHasWarnings();
      ctx.logger.warn(
        `Failed to install yarn@${versionToInstall}. Continuing because yarn is not the primary package manager for this project.`
      );
    }
  }
}

async function installSharpCli(ctx: PreDownloadBuildContext, nodeVersion: string): Promise<void> {
  const sharpCliVersion = (await spawn('sharp', ['--version'], { stdio: 'pipe' })).stdout.trim();
  try {
    await spawn('npm', ['-g', 'install', `sharp-cli@${sharpCliVersion}`], {
      logger: ctx.logger,
      env: ctx.env,
    });
  } catch (err: any) {
    ctx.logger.warn(
      { err },
      `Failed to install sharp-cli@${sharpCliVersion} for Node.js v${nodeVersion}`
    );
    ctx.logger.warn(
      `If your version of Node.js does not support ${sharpCliVersion} version of sharp-cli`
    );
    ctx.logger.warn(` - build will fallback to slower (JS only) implementation.`);
    ctx.logger.warn(
      ` - you can install different version in "eas-build-pre-install" hook (https://docs.expo.dev/build-reference/how-tos/#eas-build-specific-npm-hooks)`
    );
  }
}

async function installFastlane(ctx: PreDownloadBuildContext, version: string): Promise<void> {
  try {
    ctx.logger.info(`Installing fastlane ${version}`);
    await spawn('sudo', ['-E', 'gem', 'uninstall', '--quiet', 'fastlane'], { logger: ctx.logger });
    await spawn(
      'sudo',
      ['-E', 'gem', 'install', '--no-document', '--quiet', 'fastlane', '-v', version],
      {
        logger: ctx.logger,
        env: ctx.env,
      }
    );
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install fastlane ${version}\n`);
    throw new SystemDepsInstallError('fastlane');
  }
}

async function installCocoapods(ctx: PreDownloadBuildContext, version: string): Promise<void> {
  try {
    ctx.logger.info(`Installing CocoaPods ${version}`);
    await spawn('sudo', ['-E', 'gem', 'uninstall', '--quiet', 'cocoapods'], { logger: ctx.logger });
    await spawn(
      'sudo',
      ['-E', 'gem', 'install', '--no-document', '--quiet', 'cocoapods', '-v', version],
      {
        logger: ctx.logger,
        env: ctx.env,
      }
    );
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install CocoaPods ${version}\n`);
    throw new SystemDepsInstallError('CocoaPods');
  }
}

async function installNdk(ctx: PreDownloadBuildContext, version: string): Promise<void> {
  try {
    ctx.logger.info(`Installing NDK ${version}`);
    await spawn('sdkmanager', [`ndk;${version}`], { env: ctx.env });
    const ndkHome = `${ctx.env.ANDROID_HOME}/ndk/${version}`;
    ctx.env.ANDROID_NDK_HOME = ndkHome;
    if (!(await fs.pathExists(ndkHome))) {
      throw new Error(`NDK was not found under ${ndkHome}`);
    }
  } catch (err: any) {
    ctx.logger.error({ err }, `Failed to install NDK ${version}\n`);
    throw new SystemDepsInstallError('NDK');
  }
}

async function installCocoapodsCachePlugin(): Promise<void> {
  try {
    await spawn('sudo', [
      '-E',
      'gem',
      'install',
      '--quiet',
      path.join(__dirname, '../expo-cocoapods-proxy.gem'),
    ]);
  } catch {
    throw new Error('Failed to install expo-cocoapods-proxy');
  }
}
