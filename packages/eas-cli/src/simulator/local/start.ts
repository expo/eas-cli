import { EasCommandError } from '../../commandUtils/errors';
import Log from '../../log';
import { SIMULATOR_DOTENV_FILE_NAME } from '../env';
import {
  GetEasBuildContextAsync,
  LocalAppSource,
  installAndLaunchLocalAppAsync,
  resolveLocalAppPathAsync,
} from './app';
import { prepareLocalDeviceAsync, shutDownLocalDeviceAsync } from './device';
import {
  LocalPlatform,
  LocalSimulatorSession,
  createLocalSimulatorSessionId,
  getAgentDeviceConfigPath,
  writeAgentDeviceConfigAsync,
  writeLocalSimulatorSessionEnvAsync,
} from './session';

/** Flags that configure the remote session or its preview, which a local session does not have. */
const REMOTE_ONLY_FLAGS = [
  'import',
  'name',
  'tag',
  'system-image',
  'package-version',
  'log-source',
  'network-capture',
  'network-capture-recording',
  'network-capture-field',
  'max-duration-minutes',
  'max-idle-time-minutes',
  'resource-class',
  'egress',
  'egress-allow',
  'cors-origin',
  'frame-ancestor',
  'public-link',
] as const;

type LocalStartFlags = Partial<Record<(typeof REMOTE_ONLY_FLAGS)[number], unknown>> & {
  type?: string;
  'out-config-type'?: string;
};

/** The parsed `simulator:start` flags that a local session reads. */
export type LocalStartCommandFlags = LocalStartFlags & {
  platform?: 'android' | 'ios';
  device?: string;
  'build-id'?: string;
  'build-fingerprint'?: string;
  'application-archive-url'?: string;
  'expo-go'?: boolean;
  'sdk-version'?: string;
  'launch-arg'?: string[];
  'open-url'?: string;
  force?: boolean;
};

/** Fails when a flag only applies to remote sessions, so it is not ignored without a message. */
export function assertLocalStartFlags(flags: LocalStartFlags, hasImport: boolean): void {
  const remoteOnly = REMOTE_ONLY_FLAGS.filter(flag =>
    flag === 'import' ? hasImport : flags[flag] !== undefined
  );
  if (remoteOnly.length > 0) {
    throw new EasCommandError(
      `${remoteOnly.map(flag => `--${flag}`).join(', ')} ${remoteOnly.length === 1 ? 'applies' : 'apply'} only to remote sessions. Remove ${remoteOnly.length === 1 ? 'it' : 'them'}, or run without --local.`
    );
  }
  if (flags.type !== undefined && flags.type !== 'agent-device') {
    throw new EasCommandError('--local supports only --type agent-device.');
  }
  if (flags['out-config-type'] !== undefined && flags['out-config-type'] !== 'dotenv') {
    throw new EasCommandError(
      `--local writes ${SIMULATOR_DOTENV_FILE_NAME}, which the other simulator commands read. Remove --out-config-type env.`
    );
  }
}

type LocalAppSourceFlags = {
  buildId?: string;
  buildFingerprint?: string;
  applicationArchiveUrl?: string;
  expoGoSdkVersion?: string;
};

/** Maps the app source flags, which the command accepts one at a time, to a source. */
export function getLocalAppSource({
  buildId,
  buildFingerprint,
  applicationArchiveUrl,
  expoGoSdkVersion,
}: LocalAppSourceFlags): LocalAppSource | undefined {
  if (buildId) {
    return { kind: 'build-id', buildId };
  }
  if (buildFingerprint) {
    return { kind: 'build-fingerprint', fingerprint: buildFingerprint };
  }
  if (applicationArchiveUrl) {
    return { kind: 'archive-url', url: applicationArchiveUrl };
  }
  if (expoGoSdkVersion) {
    return { kind: 'expo-go', sdkVersion: expoGoSdkVersion };
  }
  return undefined;
}

type StartLocalSessionOptions = {
  projectDir: string;
  platform: LocalPlatform;
  device?: string;
  appSource?: LocalAppSource;
  launchArgs: string[];
  openUrl?: string;
  nonInteractive: boolean;
  getEasBuildContextAsync: GetEasBuildContextAsync;
};

/**
 * Boots or reuses a local device, installs and launches the app when a source is given, and writes
 * the session to the simulator dotenv file. A device that this call booted is shut down again when
 * a later step fails or the user interrupts the command.
 */
export async function startLocalSimulatorSessionAsync(
  options: StartLocalSessionOptions
): Promise<LocalSimulatorSession> {
  const { projectDir, platform } = options;
  const device = await prepareLocalDeviceAsync(platform, {
    device: options.device,
    nonInteractive: options.nonInteractive,
  });
  let shutDown: Promise<void> | undefined;
  // The interrupt handler and a failed step can both ask for the shutdown, which runs once.
  const shutDownBootedDeviceAsync = async (): Promise<void> => {
    shutDown ??= shutDownLocalDeviceAsync(platform, device.id).catch(shutDownError => {
      Log.warn(`Could not shut down ${device.name}: ${shutDownError}`);
    });
    await shutDown;
  };
  const onSigint = (): void => {
    if (shutDown) {
      process.exit(130);
    }
    Log.warn(`Interrupted. Shutting down ${device.name}.`);
    void shutDownBootedDeviceAsync().finally(() => process.exit(130));
  };
  if (device.bootedByStart) {
    process.on('SIGINT', onSigint);
  }
  try {
    const appId = options.appSource
      ? await installAndLaunchLocalAppAsync(
          platform,
          device.id,
          await resolveLocalAppPathAsync(
            options.appSource,
            platform,
            options.getEasBuildContextAsync
          ),
          { launchArgs: options.launchArgs, openUrl: options.openUrl }
        )
      : undefined;
    const id = createLocalSimulatorSessionId();
    const session: LocalSimulatorSession = {
      id,
      platform,
      deviceId: device.id,
      deviceName: device.name,
      bootedByStart: device.bootedByStart,
      appId,
      agentDeviceConfigPath: getAgentDeviceConfigPath(projectDir, id),
    };
    await writeAgentDeviceConfigAsync(session);
    await writeLocalSimulatorSessionEnvAsync(projectDir, session);
    return session;
  } catch (err) {
    if (device.bootedByStart) {
      await shutDownBootedDeviceAsync();
    }
    throw err;
  } finally {
    process.removeListener('SIGINT', onSigint);
  }
}

export function formatLocalSessionInstructions(session: LocalSimulatorSession): string {
  return [
    `Local ${session.platform === 'ios' ? 'iOS Simulator' : 'Android emulator'} session ${session.id} on ${session.deviceName} (${session.deviceId}).`,
    session.appId ? `Installed and launched ${session.appId}.` : 'No app was installed.',
    `${SIMULATOR_DOTENV_FILE_NAME} pins agent-device to this device. Run agent-device commands with:`,
    'eas simulator:exec npx agent-device <command>',
    `Stop the session with: eas simulator:stop${session.bootedByStart ? ' (it also shuts down the device)' : ''}`,
  ].join('\n');
}
