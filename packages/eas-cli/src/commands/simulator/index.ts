import { Flags } from '@oclif/core';
import nullthrows from 'nullthrows';

import { ApiV2Error } from '../../ApiV2Error';
import {
  AnalyticsEventProperties,
  AnalyticsWithOrchestration,
  SimulatorEvent,
  isAnalyticsOptedOutAsync,
} from '../../analytics/AnalyticsManager';
import { getAgentTelemetryContext } from '../../analytics/agent';
import { ApiV2Client } from '../../api';
import { getDeviceRunSessionPreviewUrl, getDeviceRunSessionUrl } from '../../build/utils/url';
import EasCommand from '../../commandUtils/EasCommand';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { EasCommandError } from '../../commandUtils/errors';
import {
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import { RequestError } from '../../fetch';
import {
  AppPlatform,
  DeviceRunSessionClientStopReason,
  DeviceRunSessionEgress,
  DeviceRunSessionRequestOrigin,
  DeviceRunSessionStatus,
  DeviceRunSessionType,
  JobRunStatus,
  StatuspageServiceName,
} from '../../graphql/generated';
import { DeviceRunSessionMutation } from '../../graphql/mutations/DeviceRunSessionMutation';
import { DeviceRunSessionAvailabilityQuery } from '../../graphql/queries/DeviceRunSessionAvailabilityQuery';
import { DeviceRunSessionQuery } from '../../graphql/queries/DeviceRunSessionQuery';
import Log, { link } from '../../log';
import { Ora, ora } from '../../ora';
import { promptAsync } from '../../prompts';
import {
  SIMULATOR_HIDDEN_TOPIC_ALIASES,
  SIMULATOR_TOPIC_ALIASES,
  getSimulatorCommandAliases,
  getSimulatorCommandHiddenAliases,
} from '../../simulator/commandAliases';
import {
  ControlConfigExecutionError,
  serializeControlConfigResults,
} from '../../simulator/controlConfig';
import { resolveStartConfigAsync } from '../../simulator/startConfig';
import { applyStartConfigAsync } from '../../simulator/startSetup';
import { parseEgressAllowList, runLocalEgressAsync } from '../../simulator/egress';
import { parseCorsOriginList, parseFrameAncestorList } from '../../simulator/frameAncestors';
import { parseNetworkCaptureFields } from '../../simulator/networkCapture';
import {
  EAS_SIMULATOR_EGRESS_ALLOW,
  EAS_SIMULATOR_SESSION_ID,
  EAS_SIMULATOR_SESSION_STATUS,
  EAS_SIMULATOR_SESSION_STATUS_STARTING,
  SIMULATOR_DOTENV_FILE_NAME,
  getSimulatorEnvFilePath,
  loadSimulatorEnvAsync,
  resetSimulatorEnvAsync,
  writeSimulatorEnvAsync,
} from '../../simulator/env';
import { resolveExpoGoSdkVersionAsync } from '../../simulator/expoGo';
import {
  fetchSimulatorSessionErrorsAsync,
  formatSimulatorSessionError,
} from '../../simulator/jobRunErrors';
import {
  simulatorRequestFailureReason,
  simulatorRequestProperties,
} from '../../simulator/requestAnalytics';
import {
  DEVICE_RUN_SESSION_PLATFORM_BY_FLAG_VALUE,
  DEVICE_RUN_SESSION_PLATFORM_FLAG_VALUES,
  DEVICE_RUN_SESSION_RESOURCE_CLASS_BY_FLAG_VALUE,
  DEVICE_RUN_SESSION_RESOURCE_CLASS_FLAG_VALUES,
  DEVICE_RUN_SESSION_TYPE_BY_FLAG_VALUE,
  DEVICE_RUN_SESSION_TYPE_FLAG_OPTIONS,
  DEVICE_RUN_SESSION_TYPE_FLAG_VALUES,
  DeviceRunSessionPlatformFlagValue,
  DeviceRunSessionRemoteConfig,
  formatRemoteSessionInstructions,
  formatSimulatorUnavailableMessage,
  getLocalEgressConfig,
  getPreviewApiAccess,
  getRemoteSessionEnvironmentVariables,
  sanitizeRemoteConfigForJson,
} from '../../simulator/utils';
import { enableJsonOutput, printJsonOnlyOutput } from '../../utils/json';
import { sleepAsync } from '../../utils/promise';
import { maybeWarnAboutEasOutagesAsync } from '../../utils/statuspageService';

// Allow the cold-cache client download (up to 60s) and a further minute to connect.
const EGRESS_SETUP_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 5_000; // 5 seconds
const STARTUP_POLL_INTERVAL_MS = 1_000; // 1 second
const QUEUED_FAST_POLL_DURATION_MS = 15_000; // 15 seconds
const QUEUED_BACKOFF_DURATION_MS = 45_000; // smoothly reach POLL_INTERVAL_MS at 60s queued
const STARTING_FAST_POLL_DURATION_MS = 60_000; // 1 minute
const STARTING_BACKOFF_DURATION_MS = 60_000; // smoothly reach POLL_INTERVAL_MS at 2m starting
const STARTUP_TIMEOUT_MS = 15 * 60 * 1_000; // 15 minutes, excluding time in the queue
const LONG_POLL_MAX_WAIT_MS = 25_000; // matches server max timeoutMs (0..25000)
const MAX_LONG_POLL_TRANSIENT_RETRIES = 2;
const OUT_CONFIG_TYPE_VALUES = {
  Env: 'env',
  Dotenv: 'dotenv',
} as const;
const EGRESS_FLAG_VALUES = ['local'] as const;
const IOS_SIMULATOR_UDID_PATTERN =
  /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
// An npm version or dist-tag, as build-tools checks it before it installs the package.
const EMULATOR_CAPTURE_VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/;

export default class Simulator extends EasCommand {
  static override aliases = ['simulator:start', ...getSimulatorCommandAliases('start')];
  static override hiddenAliases = [
    ...SIMULATOR_TOPIC_ALIASES,
    ...SIMULATOR_HIDDEN_TOPIC_ALIASES,
    ...getSimulatorCommandHiddenAliases('start'),
  ];
  static override description = `start a remote simulator session on EAS

Preview links require sign-in by default.

Use --import to load saved start options and actions. CLI flags override saved options, including lists:

{
  "version": 1,
  "start": {"device": "iPhone 17 Pro", "type": "web-preview-only"},
  "actions": [{"action": "appearance.set", "params": {"value": "dark"}}]
}

The start object uses CLI flag names. Saved actions run after the session is ready. Local action paths are relative to the JSON file. If an action fails, the CLI tries to stop the new session. Android supports saved start options, but not actions yet.

With local egress, actions wait for the connection and require interactive mode. In scripts, connect with simulator:egress, then run simulator:control --import separately.`;

  static override examples = [
    '$ eas simulator:start --import ./simulator.json',
    '$ eas simulator:start --import ./simulator.json --platform ios --device "iPhone 17 Pro" --json',
  ];

  static override flags = {
    import: Flags.string({
      description: 'Load start options and actions from a JSON file',
    }),
    platform: Flags.option({
      char: 'p',
      description: 'Device platform',
      options: DEVICE_RUN_SESSION_PLATFORM_FLAG_VALUES,
    })(),
    name: Flags.string({
      description:
        'Human-readable name for the simulator session, shown in eas simulator:list and on expo.dev. Defaults to unnamed.',
    }),
    tag: Flags.string({
      description:
        'Label used to group simulator sessions, for example one per app variant. Repeat for multiple tags. Stored lowercased.',
      multiple: true,
    }),
    device: Flags.string({
      description:
        'Virtual device to start for the session. On iOS, a Simulator device name (e.g. "iPhone 17 Pro"). On Android, an AVD hardware profile id (e.g. "pixel_9"). Defaults to a device chosen by the runner. eas simulator:devices lists the devices Expo suggests.',
    }),
    'system-image': Flags.string({
      description:
        'Android SDK system image package to use for the emulator (e.g. "system-images;android-35-ext15;google_apis_playstore;x86_64"). Defaults to a system image chosen by the runner. Only supported with --platform android.',
    }),
    'experimental-emulator-capture-version': Flags.string({
      description:
        'Experimental. Version of expo-emulator-capture that the Android emulator preloads: an exact version such as "0.1.0-canary-20261106-c8cd772", or a dist-tag such as "canary". It is not checked against the session\'s expo-device-hub version, so a version that the Hub does not support can break the stream. expo-device-hub then streams the emulator screen from it, if that version supports the capture. Only supported with --platform android.',
      hidden: true,
    }),
    'build-id': Flags.string({
      description: 'EAS Build to install and launch before the simulator session is ready.',
      exclusive: ['build-fingerprint', 'application-archive-url', 'expo-go'],
    }),
    'build-fingerprint': Flags.string({
      description:
        'Fingerprint hash of an EAS Build to install and launch before the simulator session is ready. Uses the most recent finished build with this fingerprint that can be installed on the simulator.',
      exclusive: ['build-id', 'application-archive-url', 'expo-go'],
    }),
    'application-archive-url': Flags.string({
      description:
        'Application archive URL to download, install, and launch before the simulator session is ready.',
      exclusive: ['build-id', 'build-fingerprint', 'expo-go'],
    }),
    'expo-go': Flags.boolean({
      description:
        "Install and launch Expo Go matching the current project's Expo SDK before the simulator session is ready.",
      exclusive: ['build-id', 'build-fingerprint', 'application-archive-url'],
    }),
    'sdk-version': Flags.string({
      description:
        'Expo SDK version used to select Expo Go when --expo-go is passed. Defaults to the current project SDK.',
    }),
    'launch-arg': Flags.string({
      description:
        'Argument passed to the installed application when it launches. Repeat for multiple arguments.',
      multiple: true,
    }),
    'open-url': Flags.string({
      description:
        'Expo or development-client URL to open in the installed application after it launches.',
    }),
    type: Flags.option({
      description:
        'Type of simulator session to create. All session types include a web preview. agent-device, appium, and argent also include an automation interface; web-preview-only includes no automation interface.',
      options: DEVICE_RUN_SESSION_TYPE_FLAG_OPTIONS,
      default: DEVICE_RUN_SESSION_TYPE_FLAG_VALUES[DeviceRunSessionType.AgentDevice],
    })(),
    'package-version': Flags.string({
      description:
        'Version of the package backing the simulator session (e.g. "0.1.3-alpha.3"). Defaults to "latest" when omitted.',
    }),
    'log-source': Flags.option({
      description:
        'Android logs to record during the session and upload afterward. Repeat to select both sources; replaces the default emulator-output selection. Device-wide device-logcat may contain credentials and personal data. Logs are not redacted.',
      options: ['emulator-output', 'device-logcat'],
      multiple: true,
    })(),
    'network-capture': Flags.boolean({
      allowNo: true,
      description:
        'Capture HTTP(S) traffic from apps on the device for live inspection (iOS only). HTTPS is decrypted, so captured traffic can contain credentials in cleartext and certificate-pinned apps fail to connect.',
    }),
    'network-capture-recording': Flags.boolean({
      description: 'Save network capture as HAR artifacts for access after the session ends.',
      dependsOn: ['network-capture'],
    }),
    'network-capture-field': Flags.string({
      description:
        'What a recording may keep beyond method, URL, status, timing and size: header, query, request-body, response-body. Repeatable or comma-separated. Defaults to none of them, because each can carry credentials.',
      multiple: true,
      dependsOn: ['network-capture'],
    }),
    'max-duration-minutes': Flags.integer({
      description:
        "Maximum duration of the simulator session in minutes before it is automatically stopped. Defaults to, and cannot exceed, the maximum session duration of the account's plan.",
      min: 0,
    }),
    'max-idle-time-minutes': Flags.integer({
      description:
        'Stop the simulator session automatically after this many minutes without session activity. When omitted, the session has no idle timeout and runs until its maximum duration.',
      min: 0,
    }),
    'resource-class': Flags.option({
      description: 'The instance type that will be used to run this simulator session',
      hidden: true,
      options: Object.values(DEVICE_RUN_SESSION_RESOURCE_CLASS_FLAG_VALUES),
    })(),
    egress: Flags.option({
      description:
        '[EXPERIMENTAL] With "local", the simulator\'s network traffic exits from this machine and fails while the egress client is disconnected. On iOS, the simulator system proxy points at this machine: HTTP(S) and WebSocket requests that honor it (WebKit, URLSession) and clients that read proxy environment variables (gRPC, libcurl) use it, and connections that ignore both are refused inside the simulator and listed, with the library that tried, in the Logs section of the session page on expo.dev. On Android, all TCP traffic from the emulator goes through its proxy to this machine; traffic that cannot (UDP, such as QUIC) is refused and listed in the same Logs section, and DNS for apps that ignore the system proxy resolves on the device host. The egress client must keep running for the life of the session.',
      options: EGRESS_FLAG_VALUES,
    })(),
    'egress-allow': Flags.string({
      description:
        'Destination on this machine or its network that the simulator may reach through local egress, as an exact host:port (for example localhost:3000). Repeat for multiple destinations. A localhost or 127.0.0.1 entry also forwards that port from the simulator host to this machine (like adb reverse), so dev server URLs that use 127.0.0.1 work. On Android, such an entry also covers 10.0.2.2 on the same port. Requires --egress local.',
      multiple: true,
      dependsOn: ['egress'],
    }),
    'cors-origin': Flags.string({
      description:
        'Origin of a page that may call the simulator preview API cross-origin, for example to render the device with @expo/hub-client, such as https://app.example.com or https://*.example.com. Repeat for multiple origins. Embedding the preview in a frame does not need this; use --frame-ancestor for that. The page still needs the printed preview URL and its token.',
      multiple: true,
    }),
    'frame-ancestor': Flags.string({
      description:
        'Origin of a page that may embed the simulator preview in a frame, such as https://app.example.com or https://*.example.com. Repeat for multiple origins. The embedding page loads the printed preview URL, which carries the session token, so anyone who can read that page can also control the simulator.',
      multiple: true,
    }),
    force: Flags.boolean({
      description:
        '[default: true] Create a new simulator session even when an existing simulator session is present in the environment.',
      default: true,
      allowNo: true,
    }),
    'out-config-type': Flags.option({
      description: `How to output simulator connection configuration. Use "env" to print shell exports, or "dotenv" to write ${SIMULATOR_DOTENV_FILE_NAME}.`,
      options: Object.values(OUT_CONFIG_TYPE_VALUES),
      default: OUT_CONFIG_TYPE_VALUES.Dotenv,
    })(),
    'public-link': Flags.boolean({
      allowNo: true,
      description:
        'Enable the simulator preview Share button and print a shareable link containing an access token. Anyone with the link can control the simulator. With --json, include previewApiUrl and its token for API clients when available.',
    }),
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.ProjectId,
    ...this.ContextOptions.ProjectDir,
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.Analytics,
  };

  async runAsync(): Promise<void> {
    // Import preflight can fail before parsing; keep diagnostics off JSON stdout.
    if (this.argv.includes('--json')) {
      enableJsonOutput();
    }
    const imported = await resolveStartConfigAsync(this.argv, Simulator.flags);
    const { flags } = await this.parse(Simulator, imported.argv);
    const { json: jsonFlag, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);

    const {
      projectId,
      projectDir,
      loggedIn: { actor, graphqlClient, authenticationInfo },
      analytics,
    } = await this.getContextAsync(Simulator, {
      nonInteractive,
    });
    const apiV2Client = new ApiV2Client(authenticationInfo);

    // The server would reject the session anyway, but check the gate first so gated
    // accounts get the upgrade link instead of a generic permission error. Expo admins
    // skip the check so they can work on any account and let the server decide.
    if (!actor.isExpoAdmin) {
      const { accountName, available } = await DeviceRunSessionAvailabilityQuery.byAppIdAsync(
        graphqlClient,
        projectId
      );
      if (!available) {
        throw new EasCommandError(formatSimulatorUnavailableMessage(accountName));
      }
    }

    // The server rejects blank names, so trim here and treat a whitespace-only
    // --name as if it had been omitted rather than surfacing a validation error.
    const name = flags.name?.trim() || undefined;
    const tags = flags.tag?.map(tag => tag.trim()).filter(tag => tag.length > 0);
    const deviceIdentifier = flags.device?.trim() || undefined;
    const systemImagePackage = flags['system-image']?.trim() || undefined;
    const logSources = flags['log-source'];
    const experimentalEmulatorCaptureVersion =
      flags['experimental-emulator-capture-version']?.trim() || undefined;
    const buildId = flags['build-id']?.trim() || undefined;
    const buildFingerprint = flags['build-fingerprint']?.trim() || undefined;
    const applicationArchiveUrlFromFlag = flags['application-archive-url']?.trim() || undefined;
    const sdkVersionFromFlag = flags['sdk-version']?.trim() || undefined;
    const launchArgs = flags['launch-arg'];
    const openUrl = flags['open-url']?.trim() || undefined;
    const resourceClass = flags['resource-class']
      ? DEVICE_RUN_SESSION_RESOURCE_CLASS_BY_FLAG_VALUE[flags['resource-class']]
      : undefined;

    if (sdkVersionFromFlag && !flags['expo-go']) {
      throw new EasCommandError('The --sdk-version flag can only be used with --expo-go.');
    }
    if (
      experimentalEmulatorCaptureVersion &&
      !EMULATOR_CAPTURE_VERSION_PATTERN.test(experimentalEmulatorCaptureVersion)
    ) {
      throw new EasCommandError(
        '--experimental-emulator-capture-version must be an npm version or dist-tag of expo-emulator-capture, for example 0.1.0-canary-20261106-c8cd772 or canary.'
      );
    }
    if (
      (launchArgs?.length || openUrl) &&
      !buildId &&
      !buildFingerprint &&
      !applicationArchiveUrlFromFlag &&
      !flags['expo-go']
    ) {
      throw new EasCommandError(
        'Launch options require an application source. Pass --build-id, --build-fingerprint, --application-archive-url, or --expo-go.'
      );
    }

    await loadSimulatorEnvAsync(projectDir);
    const existingDeviceRunSessionId = process.env[EAS_SIMULATOR_SESSION_ID];
    if (existingDeviceRunSessionId && !flags.force) {
      throw new Error(
        `Existing simulator session in environment. Use --force to create a new simulator session.`
      );
    }

    // Before the platform prompt: a typo here does not depend on the answer.
    let networkCaptureFields: string[] = [];
    try {
      networkCaptureFields = parseNetworkCaptureFields(flags['network-capture-field'] ?? []);
    } catch (err) {
      throw new EasCommandError(err instanceof Error ? err.message : String(err));
    }
    if (networkCaptureFields.length && !flags['network-capture']) {
      throw new EasCommandError('--network-capture-field requires --network-capture.');
    }
    if (flags['network-capture-recording'] && !flags['network-capture']) {
      throw new EasCommandError('--network-capture-recording requires --network-capture.');
    }

    const platform = await resolvePlatformAsync(flags.platform, nonInteractive);
    const egress = flags.egress === 'local' ? DeviceRunSessionEgress.Local : undefined;
    if (logSources && platform !== AppPlatform.Android) {
      throw new EasCommandError(
        '--log-source selects Android emulator logs. Pass --platform android.'
      );
    }
    if (systemImagePackage && platform !== AppPlatform.Android) {
      throw new EasCommandError('--system-image is only supported with --platform android.');
    }
    // Session images get new Simulator UDIDs each time they are updated, so only a name is stable.
    if (
      platform === AppPlatform.Ios &&
      deviceIdentifier &&
      IOS_SIMULATOR_UDID_PATTERN.test(deviceIdentifier)
    ) {
      throw new EasCommandError(
        'iOS Simulator UDIDs are not supported. Pass a Simulator name to --device, such as "iPhone 17 Pro". Run eas simulator:devices to list the devices.'
      );
    }
    if (experimentalEmulatorCaptureVersion && platform !== AppPlatform.Android) {
      throw new EasCommandError(
        '--experimental-emulator-capture-version is only supported with --platform android.'
      );
    }
    let egressAllow: string[] = [];
    try {
      egressAllow = parseEgressAllowList(flags['egress-allow'] ?? []);
    } catch (err) {
      throw new EasCommandError(err instanceof Error ? err.message : String(err));
    }
    let frameAncestors: string[] = [];
    try {
      frameAncestors = parseFrameAncestorList(flags['frame-ancestor'] ?? []);
    } catch (err) {
      throw new EasCommandError(err instanceof Error ? err.message : String(err));
    }
    let corsOrigins: string[] = [];
    try {
      corsOrigins = parseCorsOriginList(flags['cors-origin'] ?? []);
    } catch (err) {
      throw new EasCommandError(err instanceof Error ? err.message : String(err));
    }
    if (flags['network-capture'] && platform !== AppPlatform.Ios) {
      throw new EasCommandError(
        'Network capture is only supported on iOS simulator sessions. Re-run without --network-capture, or pass --platform ios.'
      );
    }

    if (platform === AppPlatform.Android && imported.config?.actions?.length) {
      throw new EasCommandError(
        'Imported control actions are not supported on Android yet. Remove actions to import only start settings, or use --platform ios.'
      );
    }

    if (nonInteractive && egress && imported.config?.actions?.length) {
      throw new EasCommandError(
        'Imported actions with local egress require interactive mode. Start without actions, connect eas simulator:egress, then run eas simulator:control --import with the same file.'
      );
    }

    // Only a web-preview-only session runs the expo-device-hub version from --package-version.
    if (
      experimentalEmulatorCaptureVersion &&
      !(
        flags.type === DEVICE_RUN_SESSION_TYPE_FLAG_VALUES[DeviceRunSessionType.WebPreviewOnly] &&
        flags['package-version']
      )
    ) {
      Log.warn(
        'The emulator capture needs an expo-device-hub version that supports it. This session uses the latest expo-device-hub release. To select another version, use --type web-preview-only with --package-version.'
      );
      Log.newLine();
    }
    const expoGoSdkVersion = flags['expo-go']
      ? await resolveExpoGoSdkVersionAsync({ projectDir, sdkVersion: sdkVersionFromFlag })
      : undefined;

    if (existingDeviceRunSessionId) {
      Log.warn(
        `  Overwriting previous simulator session (id: ${existingDeviceRunSessionId}). ` +
          `The previous remote session will continue running until stopped. ` +
          `To stop it, run: eas simulator:stop --id ${existingDeviceRunSessionId}`
      );
      Log.newLine();
    }

    // Same services as the outage banner on the simulator pages of the website.
    await maybeWarnAboutEasOutagesAsync(graphqlClient, [
      StatuspageServiceName.EasSimulator,
      StatuspageServiceName.EasWorkflows,
    ]);

    const createSpinner = ora('🚀 Creating simulator session').start();
    let deviceRunSessionId: string;
    let deviceRunSessionUrl: string;
    let deviceRunSessionPreviewUrl: string;
    let sessionInterrupt: SessionInterrupt | undefined;
    try {
      const agentIdentity = await agentIdentityInputAsync();
      const requestProperties = simulatorRequestProperties({
        projectId,
        type: flags.type,
        platform,
        hasBuildId: !!buildId || !!buildFingerprint,
        hasArchiveUrl: !!applicationArchiveUrlFromFlag,
        expoGo: !!expoGoSdkVersion,
        packageVersion: flags['package-version'],
        nonInteractive,
      });
      const android = {
        ...(deviceIdentifier ? { deviceIdentifier } : {}),
        ...(systemImagePackage ? { systemImagePackage } : {}),
        ...(logSources ? { logSources } : {}),
        ...(experimentalEmulatorCaptureVersion ? { experimentalEmulatorCaptureVersion } : {}),
      };
      const platformInput =
        platform === AppPlatform.Ios
          ? deviceIdentifier
            ? { ios: { deviceIdentifier } }
            : {}
          : Object.keys(android).length
            ? { android }
            : {};
      const session = await withSimulatorRequestAnalyticsAsync(
        analytics,
        requestProperties,
        createSpinner,
        () =>
          DeviceRunSessionMutation.createDeviceRunSessionAsync(graphqlClient, {
            appId: projectId,
            name,
            ...(tags?.length ? { tags } : {}),
            platform,
            type: DEVICE_RUN_SESSION_TYPE_BY_FLAG_VALUE[flags.type],
            publicPreview: flags['public-link'] ?? false,
            packageVersion: flags['package-version'],
            networkCapture: flags['network-capture'],
            ...(flags['network-capture-recording'] ? { networkCaptureRecording: true } : {}),
            ...(networkCaptureFields.length ? { networkCaptureFields } : {}),
            ...platformInput,
            ...(buildId ? { buildId } : {}),
            ...(buildFingerprint ? { buildFingerprint } : {}),
            ...(applicationArchiveUrlFromFlag
              ? { applicationArchiveUrl: applicationArchiveUrlFromFlag }
              : {}),
            ...(expoGoSdkVersion ? { expoGo: true, sdkVersion: expoGoSdkVersion } : {}),
            ...(launchArgs?.length ? { launchArgs } : {}),
            ...(openUrl ? { openUrl } : {}),
            ...(resourceClass ? { resourceClass } : {}),
            ...(egress ? { egress } : {}),
            ...(frameAncestors.length ? { frameAncestors } : {}),
            ...(corsOrigins.length ? { corsOrigins } : {}),
            requestOrigin: DeviceRunSessionRequestOrigin.EasCli,
            ...agentIdentity,
            maxRunTimeMinutes: flags['max-duration-minutes'],
            maxIdleTimeMinutes: flags['max-idle-time-minutes'],
          }),
        createdSession =>
          stopDeviceRunSessionCreatedAfterCancelAsync(graphqlClient, createdSession.id)
      );
      deviceRunSessionId = session.id;
      nullthrows(session.turtleJobRun?.id, 'Expected simulator session to start');
      deviceRunSessionUrl = getDeviceRunSessionUrl(
        session.app.ownerAccount.name,
        session.app.slug,
        deviceRunSessionId
      );
      deviceRunSessionPreviewUrl = getDeviceRunSessionPreviewUrl(
        session.app.ownerAccount.name,
        session.app.slug,
        deviceRunSessionId
      );
      sessionInterrupt = registerSessionInterrupt(deviceRunSessionId);
      const simulatorEnvWritten =
        !jsonFlag &&
        !imported.config?.actions?.length &&
        flags['out-config-type'] === OUT_CONFIG_TYPE_VALUES.Dotenv
          ? await writeSimulatorEnvSafelyAsync(projectDir, {
              // Before the session ID; see EAS_SIMULATOR_SESSION_STATUS.
              [EAS_SIMULATOR_SESSION_STATUS]: EAS_SIMULATOR_SESSION_STATUS_STARTING,
              [EAS_SIMULATOR_SESSION_ID]: deviceRunSessionId,
            })
          : false;
      createSpinner.succeed(
        `Simulator session created (id: ${deviceRunSessionId}${
          simulatorEnvWritten ? `, saved to ${getSimulatorEnvFilePath(projectDir)}` : ''
        }) ${link(deviceRunSessionUrl)}`
      );
      if (flags['network-capture']) {
        Log.warn(
          'Network capture was requested. HTTPS is decrypted, so captured traffic can contain credentials in cleartext. Relaunch an installed app to capture its traffic.'
        );
      }
    } catch (err) {
      createSpinner.fail('Failed to create simulator session');
      sessionInterrupt?.dispose();
      throw err;
    }

    const pollSpinner = ora(`⏳ Waiting for ${flags.type} session to be ready`).start();
    const initialNow = Date.now();
    let startingSince: number | undefined = initialNow;
    let startupDeadline: number | undefined = initialNow + STARTUP_TIMEOUT_MS;
    let queuedSince: number | undefined;
    let remoteConfig: DeviceRunSessionRemoteConfig | undefined;
    let jobRunEnded = false;
    let useLongPoll = true;
    let transientWaitErrors = 0;

    try {
      while (!sessionInterrupt.signal.aborted) {
        if (useLongPoll) {
          const waitMs =
            startupDeadline !== undefined
              ? Math.max(
                  0,
                  Math.min(LONG_POLL_MAX_WAIT_MS, Math.floor(startupDeadline - Date.now()))
                )
              : LONG_POLL_MAX_WAIT_MS;
          const waitTimeoutController = new AbortController();
          const waitTimeoutId = setTimeout(() => {
            waitTimeoutController.abort(new Error('Simulator wait request timed out.'));
          }, waitMs + 10_000);
          waitTimeoutId.unref?.();
          const waitRequestSignal = AbortSignal.any([
            sessionInterrupt.signal,
            waitTimeoutController.signal,
          ]);
          const waitPromise = apiV2Client.getAsync(
            `device-run-sessions/${encodeURIComponent(deviceRunSessionId)}/wait?timeoutMs=${waitMs}`,
            { signal: waitRequestSignal }
          );
          // Avoid an unhandled rejection if abortPromise wins the race before fetch rejects.
          waitPromise.catch(() => {});

          let waitResponse: unknown;
          try {
            waitResponse = await Promise.race([
              waitPromise,
              sessionInterrupt.abortPromise.then(() => undefined),
            ]);
          } catch (err) {
            if (sessionInterrupt.signal.aborted) {
              break;
            }
            const status = getHttpStatus(err);
            if (status === 404 || status === 405) {
              Log.debug(
                `Simulator wait endpoint unavailable (HTTP ${status}); falling back to GraphQL polling.`
              );
              useLongPoll = false;
              continue;
            }
            if (status === undefined || status === 408 || status === 429 || status >= 500) {
              if (startupDeadline !== undefined && Date.now() >= startupDeadline) {
                useLongPoll = false;
                continue;
              }
              transientWaitErrors += 1;
              if (transientWaitErrors <= MAX_LONG_POLL_TRANSIENT_RETRIES) {
                Log.debug(
                  `Simulator wait request failed transiently: ${
                    err instanceof Error ? err.message : String(err)
                  }`
                );
                await sleepAsync(STARTUP_POLL_INTERVAL_MS, sessionInterrupt.signal);
                continue;
              }
              Log.debug(
                `Simulator wait request failed repeatedly (${transientWaitErrors}x); falling back to GraphQL polling.`
              );
              useLongPoll = false;
              continue;
            }
            throw err;
          } finally {
            clearTimeout(waitTimeoutId);
          }

          if (sessionInterrupt.signal.aborted) {
            break;
          }

          transientWaitErrors = 0;
          const waitResult = parseDeviceRunSessionWaitResult(waitResponse);
          if (!waitResult) {
            Log.debug('Unexpected simulator wait response; falling back to GraphQL polling.');
            useLongPoll = false;
            continue;
          }

          if (!isWaitReadyOrTerminal(waitResult)) {
            const now = Date.now();
            if (isWaitResultQueued(waitResult)) {
              startingSince = undefined;
              startupDeadline = undefined;
              queuedSince ??= now;
              pollSpinner.text = '⏳ Simulator session queued or waiting for available concurrency';
            } else {
              queuedSince = undefined;
              startingSince ??= now;
              startupDeadline ??= now + STARTUP_TIMEOUT_MS;
              pollSpinner.text = `⏳ Waiting for ${flags.type} session to start`;
              if (now >= startupDeadline) {
                break;
              }
            }
            continue;
          }
        }

        const session = await Promise.race([
          DeviceRunSessionQuery.byIdAsync(graphqlClient, deviceRunSessionId),
          sessionInterrupt.abortPromise,
        ]);

        if (!session) {
          break;
        }

        if (
          session.status === DeviceRunSessionStatus.Errored ||
          session.status === DeviceRunSessionStatus.Stopped
        ) {
          throw new Error(
            `Simulator session ${deviceRunSessionId} ${session.status.toLowerCase()} before the ${flags.type} session was ready. ${link(deviceRunSessionUrl)}${await formatJobRunErrorsAsync(graphqlClient, deviceRunSessionId, sessionInterrupt.signal)}`
          );
        }

        const jobRunStatus = session.turtleJobRun?.status;
        if (
          jobRunStatus === JobRunStatus.Errored ||
          jobRunStatus === JobRunStatus.Canceled ||
          jobRunStatus === JobRunStatus.Finished
        ) {
          jobRunEnded = true;
          throw new Error(
            `Turtle job run for simulator session ${deviceRunSessionId} ${jobRunStatus.toLowerCase()} before the ${flags.type} session was ready. ${link(deviceRunSessionUrl)}${await formatJobRunErrorsAsync(graphqlClient, deviceRunSessionId, sessionInterrupt.signal)}`
          );
        }

        if (session.remoteConfig) {
          remoteConfig = session.remoteConfig;
          pollSpinner.succeed(`🎉 ${flags.type} session is ready`);
          break;
        }

        const now = Date.now();
        let pollIntervalMs: number;
        if (jobRunStatus === JobRunStatus.New || jobRunStatus === JobRunStatus.InQueue) {
          startingSince = undefined;
          startupDeadline = undefined;
          queuedSince ??= now;
          pollSpinner.text = '⏳ Simulator session queued or waiting for available concurrency';
          pollIntervalMs = getStartupPollIntervalMs({
            isQueued: true,
            elapsedMs: Math.max(0, now - queuedSince),
          });
        } else {
          queuedSince = undefined;
          startingSince ??= now;
          startupDeadline ??= now + STARTUP_TIMEOUT_MS;
          pollSpinner.text = `⏳ Waiting for ${flags.type} session to start`;
          if (now >= startupDeadline) {
            break;
          }
          pollIntervalMs = getStartupPollIntervalMs({
            isQueued: false,
            elapsedMs: Math.max(0, now - startingSince),
          });
        }

        await sleepAsync(pollIntervalMs, sessionInterrupt.signal);
      }
    } catch (err) {
      pollSpinner.fail(`Failed while polling for ${flags.type} session to be ready`);
      if (
        await ensureDeviceRunSessionStoppedSafelyAsync(
          graphqlClient,
          deviceRunSessionId,
          // When the job run already ended, send no reason, so the server keeps its own reason.
          jobRunEnded ? undefined : DeviceRunSessionClientStopReason.ClientError
        )
      ) {
        await resetUnreadySimulatorEnvAsync(projectDir, deviceRunSessionId);
      }
      sessionInterrupt.dispose();
      throw err;
    }

    if (sessionInterrupt.signal.aborted) {
      await stopDeviceRunSessionAfterInterruptAsync({
        graphqlClient,
        deviceRunSessionId,
        projectDir,
        spinner: pollSpinner,
        sessionInterrupt,
      });
      return;
    }

    if (!remoteConfig) {
      pollSpinner.fail(`Timed out waiting for ${flags.type} session to start`);
      if (
        await ensureDeviceRunSessionStoppedSafelyAsync(
          graphqlClient,
          deviceRunSessionId,
          DeviceRunSessionClientStopReason.ClientStartupTimeout
        )
      ) {
        await resetUnreadySimulatorEnvAsync(projectDir, deviceRunSessionId);
      }
      sessionInterrupt.dispose();
      throw new Error(
        `Timed out after ${Math.round(STARTUP_TIMEOUT_MS / 1000)}s waiting for ${flags.type} session to start (excluding time in the queue). ${link(deviceRunSessionUrl)}`
      );
    }

    const localEgress = getLocalEgressConfig(remoteConfig, egressAllow, platform);
    let egressPromise: Promise<void> | undefined;
    let egressError: Error | undefined;
    const egressAbortController = new AbortController();
    let markEgressReady: () => void;
    const egressReady = new Promise<void>(resolve => {
      markEgressReady = resolve;
    });
    const onSessionAbort = (): void => {
      egressAbortController.abort();
    };
    const startLocalEgress = (): void => {
      if (localEgress && !nonInteractive) {
        sessionInterrupt.signal.addEventListener('abort', onSessionAbort, { once: true });
        egressPromise = runLocalEgressAsync({
          ...localEgress,
          signal: egressAbortController.signal,
          onConnected: () => {
            markEgressReady();
            Log.succeed('Egress tunnel connected.');
          },
          onDisconnected: () => {
            Log.warn(
              'Egress tunnel disconnected; reconnecting. Proxied HTTP(S) requests are unavailable until it reconnects.'
            );
          },
        }).catch(err => {
          egressError = err instanceof Error ? err : new Error(String(err));
          Log.error(
            `${err instanceof Error ? err.message : String(err)} Stopping the simulator session.`
          );
          sessionInterrupt.abort();
        });
      }
    };
    const writeReadySimulatorEnvAsync = async (): Promise<boolean> => {
      if (flags['out-config-type'] !== OUT_CONFIG_TYPE_VALUES.Dotenv) {
        return false;
      }
      const written = await writeSimulatorEnvSafelyAsync(projectDir, {
        ...getRemoteSessionEnvironmentVariables(remoteConfig, { egressAllow, platform }),
        [EAS_SIMULATOR_SESSION_ID]: deviceRunSessionId,
      });
      if (!written) {
        // Do not print the connection variables here: they hold the session's credentials, and
        // the user did not ask for them in the output.
        Log.warn(
          `\`eas simulator:exec\` cannot use this session, because its configuration could not be written to ${getSimulatorEnvFilePath(projectDir)}. ` +
            `To see how to connect to this session, run \`eas simulator:get --id ${deviceRunSessionId}\`.` +
            // The destinations come from this command's flags. The server does not have them.
            (nonInteractive && localEgress?.allow.length
              ? ` That command does not know the \`--egress-allow\` destinations. Before you run the egress client, also set ${EAS_SIMULATOR_EGRESS_ALLOW}='${localEgress.allow.join(',')}'.`
              : '')
        );
      }
      return written;
    };
    try {
      // With imported actions, the session is saved after the import.
      let sessionFileWritten = true;
      if (!jsonFlag && !imported.config?.actions?.length) {
        sessionFileWritten = await writeReadySimulatorEnvAsync();
      }

      if (sessionInterrupt.signal.aborted && !egressError) {
        await stopDeviceRunSessionAfterInterruptAsync({
          graphqlClient,
          deviceRunSessionId,
          projectDir,
          spinner: pollSpinner,
          sessionInterrupt,
        });
        return;
      }

      if (!jsonFlag) {
        Log.newLine();
        Log.log(
          formatRemoteSessionInstructions(remoteConfig, flags['out-config-type'], {
            egressAllow,
            egressClientRunsInline: !nonInteractive,
            sessionUrl: deviceRunSessionUrl,
            privatePreviewUrl: deviceRunSessionPreviewUrl,
            publicLink: flags['public-link'],
            frameAncestors,
            corsOrigins,
            platform,
            sessionFileWritten,
          })
        );
        Log.newLine();
        if (nonInteractive) {
          Log.log(
            `When you are done, stop the session with: eas simulator:stop --id ${deviceRunSessionId}`
          );
        }
      }

      let setup:
        | { config: string; results: ReturnType<typeof serializeControlConfigResults> }
        | undefined;
      if (imported.config?.actions?.length) {
        const total = imported.config.actions.length;
        if (!jsonFlag) {
          Log.newLine();
          Log.log(
            `Importing ${total} action${total === 1 ? '' : 's'} from ${imported.config.path}`
          );
        }
        startLocalEgress();
        const setupSpinner = ora('Importing simulator configuration').start();
        try {
          if (egress && !localEgress) {
            throw new Error('The ready session did not provide local egress connection settings.');
          }
          if (egressPromise) {
            setupSpinner.text = 'Waiting for local egress before applying configuration';
            let timer: NodeJS.Timeout | undefined;
            try {
              await Promise.race([
                egressReady,
                egressPromise,
                sessionInterrupt.abortPromise,
                new Promise<never>((_resolve, reject) => {
                  timer = setTimeout(() => {
                    reject(new Error('Local egress did not connect within 120 seconds.'));
                  }, EGRESS_SETUP_TIMEOUT_MS);
                  timer.unref();
                }),
              ]);
            } finally {
              clearTimeout(timer);
            }
            if (egressError) {
              throw egressError;
            }
            sessionInterrupt.signal.throwIfAborted();
          }
          const access = getPreviewApiAccess(remoteConfig);
          if (!access) {
            throw new Error(
              'This session does not expose an authenticated preview API for control actions.'
            );
          }
          const results = await applyStartConfigAsync(access, imported.config, {
            signal: sessionInterrupt.signal,
            onProgress: jsonFlag
              ? undefined
              : progress => {
                  const label = `[${progress.step}/${progress.total}] ${progress.action}`;
                  if (progress.status === 'running') {
                    setupSpinner.start(label);
                  } else {
                    setupSpinner.succeed(`${label} completed`);
                    if (progress.result.file) {
                      Log.log(`Saved ${progress.result.file}`);
                    } else if (progress.result.output) {
                      Log.log(progress.result.output);
                    }
                  }
                },
          });
          sessionInterrupt.signal.throwIfAborted();
          setup = { config: imported.config.path, results: serializeControlConfigResults(results) };
          setupSpinner.succeed(
            `Import complete: ${total} action${total === 1 ? '' : 's'} completed`
          );
        } catch (caught) {
          egressAbortController.abort();
          await egressPromise;
          const error = egressError ?? caught;
          if (sessionInterrupt.signal.aborted && !egressError) {
            await stopDeviceRunSessionAfterInterruptAsync({
              graphqlClient,
              deviceRunSessionId,
              projectDir,
              spinner: setupSpinner,
              sessionInterrupt,
            });
            return;
          }
          if (error instanceof ControlConfigExecutionError) {
            setupSpinner.fail(`[${error.step}/${total}] ${error.action} failed`);
            if (!jsonFlag) {
              const skipped = total - error.step;
              Log.log(`${error.completed.length} completed · 1 failed · ${skipped} skipped`);
              for (const [index, action] of imported.config.actions.entries()) {
                if (index >= error.step) {
                  Log.log(`  [${index + 1}/${total}] ${action.action} skipped`);
                }
              }
            }
          } else {
            setupSpinner.fail('Simulator configuration import failed');
          }
          const stopped = await ensureDeviceRunSessionStoppedSafelyAsync(
            graphqlClient,
            deviceRunSessionId,
            DeviceRunSessionClientStopReason.ClientError
          );
          if (stopped) {
            if (!jsonFlag) {
              Log.succeed('Stopped the simulator session after setup failed.');
            }
            await resetSimulatorEnvAsync(projectDir, deviceRunSessionId).catch(error => {
              Log.warn(
                `The session stopped, but ${SIMULATOR_DOTENV_FILE_NAME} could not be cleaned up: ${error instanceof Error ? error.message : String(error)}`
              );
            });
          } else {
            Log.warn(
              `Could not confirm cleanup. Run eas simulator:stop --id ${deviceRunSessionId} to stop the session.`
            );
          }
          sessionInterrupt.dispose();
          if (jsonFlag) {
            printJsonOnlyOutput({
              id: deviceRunSessionId,
              deviceRunSessionUrl,
              stopped,
              setup: {
                config: imported.config.path,
                results:
                  error instanceof ControlConfigExecutionError
                    ? serializeControlConfigResults(error.completed)
                    : [],
                error: {
                  ...(error instanceof ControlConfigExecutionError
                    ? { step: error.step, action: error.action }
                    : {}),
                  message: error instanceof Error ? error.message : String(error),
                },
              },
            });
            process.exitCode = 1;
            return;
          }
          throw error;
        }
      }

      let simulatorEnvWritten = false;
      if (jsonFlag || imported.config?.actions?.length) {
        // Keep the previous session's saved credentials until setup succeeds.
        simulatorEnvWritten = await writeReadySimulatorEnvAsync();
        if (sessionInterrupt.signal.aborted && !egressError) {
          await stopDeviceRunSessionAfterInterruptAsync({
            graphqlClient,
            deviceRunSessionId,
            projectDir,
            spinner: pollSpinner,
            sessionInterrupt,
          });
          return;
        }
        if (simulatorEnvWritten && !jsonFlag) {
          Log.log(`Saved the session configuration to ${getSimulatorEnvFilePath(projectDir)}`);
        }
      }
      if (jsonFlag) {
        sessionInterrupt.dispose();
        printJsonOnlyOutput({
          id: deviceRunSessionId,
          name,
          type: flags.type,
          deviceRunSessionUrl,
          ...(simulatorEnvWritten
            ? { simulatorEnvFilePath: getSimulatorEnvFilePath(projectDir) }
            : {}),
          ...(setup ? { setup } : {}),
          remoteConfig: sanitizeRemoteConfigForJson(
            remoteConfig,
            deviceRunSessionPreviewUrl,
            flags['public-link'],
            { hasEmbedOrigins: frameAncestors.length > 0 || corsOrigins.length > 0 }
          ),
        });
        return;
      }

      if (nonInteractive) {
        sessionInterrupt.dispose();
        return;
      }

      if (!imported.config?.actions?.length) {
        startLocalEgress();
      }

      await waitForSessionEndOrInterruptAsync({
        graphqlClient,
        deviceRunSessionId,
        deviceRunSessionUrl,
        projectDir,
        sessionInterrupt,
        // A local egress failure stops the session through the same interrupt as Ctrl+C.
        getStopReason: () =>
          egressError
            ? DeviceRunSessionClientStopReason.ClientError
            : DeviceRunSessionClientStopReason.UserStopped,
      });
      if (egressError) {
        throw egressError;
      }
    } finally {
      sessionInterrupt.signal.removeEventListener('abort', onSessionAbort);
      egressAbortController.abort();
      await egressPromise;
    }
  }
}

type DeviceRunSessionWaitStatus =
  | 'new'
  | 'queued'
  | 'starting'
  | 'in-progress'
  | 'stopped'
  | 'errored';

type DeviceRunSessionWaitJobRunStatus =
  | 'new'
  | 'in-queue'
  | 'in-progress'
  | 'pending-cancel'
  | 'errored'
  | 'finished'
  | 'canceled';

interface DeviceRunSessionWaitResult {
  status: DeviceRunSessionWaitStatus;
  ready: boolean;
  jobRunStatus: DeviceRunSessionWaitJobRunStatus | null;
}

function parseDeviceRunSessionWaitResult(response: unknown): DeviceRunSessionWaitResult | null {
  if (!response || typeof response !== 'object') {
    return null;
  }
  const data = (response as { data?: unknown }).data;
  if (!data || typeof data !== 'object') {
    return null;
  }
  const candidate = data as Record<string, unknown>;
  if (typeof candidate.ready !== 'boolean' || typeof candidate.status !== 'string') {
    return null;
  }
  const jobRunStatus = typeof candidate.jobRunStatus === 'string' ? candidate.jobRunStatus : null;
  return {
    status: candidate.status as DeviceRunSessionWaitStatus,
    ready: candidate.ready,
    jobRunStatus: jobRunStatus as DeviceRunSessionWaitJobRunStatus | null,
  };
}

function isWaitReadyOrTerminal(waitResult: DeviceRunSessionWaitResult): boolean {
  return (
    waitResult.ready ||
    waitResult.status === 'stopped' ||
    waitResult.status === 'errored' ||
    waitResult.jobRunStatus === 'errored' ||
    waitResult.jobRunStatus === 'canceled' ||
    waitResult.jobRunStatus === 'finished'
  );
}

function isWaitResultQueued(waitResult: DeviceRunSessionWaitResult): boolean {
  return (
    waitResult.jobRunStatus === 'new' ||
    waitResult.jobRunStatus === 'in-queue' ||
    (waitResult.jobRunStatus === null && waitResult.status === 'queued')
  );
}

function getHttpStatus(error: unknown): number | undefined {
  if (error instanceof ApiV2Error) {
    return error.httpStatus;
  }
  if (error instanceof RequestError) {
    return error.response.status;
  }
  if (
    error instanceof Error &&
    'httpStatus' in error &&
    typeof (error as { httpStatus?: unknown }).httpStatus === 'number'
  ) {
    return (error as { httpStatus: number }).httpStatus;
  }
  return undefined;
}

function getStartupPollIntervalMs({
  isQueued,
  elapsedMs,
}: {
  isQueued: boolean;
  elapsedMs: number;
}): number {
  const fastDurationMs = isQueued ? QUEUED_FAST_POLL_DURATION_MS : STARTING_FAST_POLL_DURATION_MS;
  const backoffDurationMs = isQueued ? QUEUED_BACKOFF_DURATION_MS : STARTING_BACKOFF_DURATION_MS;
  if (elapsedMs <= fastDurationMs) {
    return STARTUP_POLL_INTERVAL_MS;
  }
  const progress = Math.min(1, (elapsedMs - fastDurationMs) / backoffDurationMs);
  return Math.round(
    STARTUP_POLL_INTERVAL_MS + (POLL_INTERVAL_MS - STARTUP_POLL_INTERVAL_MS) * progress
  );
}

// Returns the reasons the session's job run failed, one per line, or an empty string when none are available.
async function formatJobRunErrorsAsync(
  graphqlClient: ExpoGraphqlClient,
  deviceRunSessionId: string,
  signal: AbortSignal
): Promise<string> {
  const errors = await fetchSimulatorSessionErrorsAsync(graphqlClient, deviceRunSessionId, {
    signal,
  });
  return errors.map(error => `\n${formatSimulatorSessionError(error)}`).join('');
}

async function resolvePlatformAsync(
  platform: DeviceRunSessionPlatformFlagValue | undefined,
  nonInteractive: boolean
): Promise<AppPlatform> {
  if (platform) {
    return DEVICE_RUN_SESSION_PLATFORM_BY_FLAG_VALUE[platform];
  }

  if (nonInteractive) {
    throw new Error('The --platform flag must be set when running in non-interactive mode.');
  }

  const { selectedPlatform } = await promptAsync({
    type: 'select',
    message: 'Select platform',
    name: 'selectedPlatform',
    choices: [
      { title: 'Android', value: AppPlatform.Android },
      { title: 'iOS', value: AppPlatform.Ios },
    ],
  });
  return selectedPlatform;
}

async function writeSimulatorEnvSafelyAsync(
  projectDir: string,
  environmentVariables: Record<string, string>
): Promise<boolean> {
  try {
    await writeSimulatorEnvAsync(projectDir, environmentVariables);
    return true;
  } catch (err) {
    Log.warn(
      `Failed to write simulator environment variables to ${getSimulatorEnvFilePath(projectDir)}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return false;
  }
}

async function waitForSessionEndOrInterruptAsync({
  graphqlClient,
  deviceRunSessionId,
  deviceRunSessionUrl,
  projectDir,
  sessionInterrupt,
  getStopReason,
}: {
  graphqlClient: ExpoGraphqlClient;
  deviceRunSessionId: string;
  deviceRunSessionUrl: string;
  projectDir: string;
  sessionInterrupt: SessionInterrupt;
  getStopReason: () => DeviceRunSessionClientStopReason;
}): Promise<void> {
  Log.log(
    `To stop the session from another shell, run: eas simulator:stop --id ${deviceRunSessionId}`
  );
  // Keep the spinner text short so it fits on one line. When the text wraps, resizing the
  // terminal can leave copies of the spinner line behind.
  const spinner = ora('Simulator session active — press Ctrl+C to stop').start();

  const { signal } = sessionInterrupt;
  try {
    while (!signal.aborted) {
      let session;
      try {
        session = await DeviceRunSessionQuery.byIdAsync(graphqlClient, deviceRunSessionId);
      } catch (err) {
        Log.debug(
          `Failed to poll simulator session: ${err instanceof Error ? err.message : String(err)}`
        );
        await sleepAsync(POLL_INTERVAL_MS, signal);
        continue;
      }

      const jobRunStatus = session.turtleJobRun?.status;
      if (
        session.status === DeviceRunSessionStatus.Errored ||
        jobRunStatus === JobRunStatus.Errored
      ) {
        spinner.fail(`Simulator session errored. ${link(deviceRunSessionUrl)}`);
        throw new Error(
          `Simulator session ${deviceRunSessionId} errored.${await formatJobRunErrorsAsync(graphqlClient, deviceRunSessionId, signal)}`
        );
      }
      if (
        session.status === DeviceRunSessionStatus.Stopped ||
        jobRunStatus === JobRunStatus.Canceled ||
        jobRunStatus === JobRunStatus.Finished
      ) {
        spinner.succeed(`Simulator session ended. ${link(deviceRunSessionUrl)}`);
        await resetSimulatorEnvVerboseAsync(projectDir, deviceRunSessionId);
        return;
      }

      await sleepAsync(POLL_INTERVAL_MS, signal);
    }

    spinner.text = 'Stopping simulator session...';
    const stopped = await ensureDeviceRunSessionStoppedSafelyAsync(
      graphqlClient,
      deviceRunSessionId,
      getStopReason()
    );
    if (stopped) {
      spinner.succeed('Simulator session stopped');
      await resetSimulatorEnvVerboseAsync(projectDir, deviceRunSessionId);
    } else {
      spinner.fail(
        `Could not confirm the simulator session was stopped. Run \`eas simulator:stop --id ${deviceRunSessionId}\` to terminate it and avoid unexpected charges.`
      );
    }
  } finally {
    sessionInterrupt.dispose();
  }
}

type SessionInterrupt = {
  signal: AbortSignal;
  abortPromise: Promise<void>;
  /** Stop the session as if the user had pressed Ctrl+C. */
  abort: () => void;
  dispose: () => void;
};

function registerSessionInterrupt(deviceRunSessionId: string): SessionInterrupt {
  const abortController = new AbortController();
  const { signal } = abortController;
  const abortPromise = new Promise<void>(resolve => {
    signal.addEventListener(
      'abort',
      () => {
        resolve();
      },
      { once: true }
    );
  });
  const sigintHandler = (): void => {
    if (signal.aborted) {
      // Force exit on a second Ctrl+C in case cleanup is hanging. The session may still be
      // running on EAS, so tell the user how to make sure it gets terminated.
      Log.error(
        `Aborted before the simulator session could be stopped. Run \`eas simulator:stop --id ${deviceRunSessionId}\` to terminate it and avoid unexpected charges.`
      );
      process.exit(130);
    }
    abortController.abort();
  };
  process.on('SIGINT', sigintHandler);

  return {
    signal,
    abortPromise,
    abort: () => {
      abortController.abort();
    },
    dispose: () => process.removeListener('SIGINT', sigintHandler),
  };
}

async function stopDeviceRunSessionAfterInterruptAsync({
  graphqlClient,
  deviceRunSessionId,
  projectDir,
  spinner,
  sessionInterrupt,
}: {
  graphqlClient: ExpoGraphqlClient;
  deviceRunSessionId: string;
  projectDir: string;
  spinner: ReturnType<typeof ora>;
  sessionInterrupt: SessionInterrupt;
}): Promise<void> {
  try {
    spinner.text = 'Stopping simulator session...';
    const stopped = await ensureDeviceRunSessionStoppedSafelyAsync(
      graphqlClient,
      deviceRunSessionId,
      DeviceRunSessionClientStopReason.UserStopped
    );
    if (stopped) {
      spinner.succeed('Simulator session stopped');
      await resetSimulatorEnvVerboseAsync(projectDir, deviceRunSessionId);
    } else {
      spinner.fail(
        `Could not confirm the simulator session was stopped. Run \`eas simulator:stop --id ${deviceRunSessionId}\` to terminate it and avoid unexpected charges.`
      );
    }
  } finally {
    sessionInterrupt.dispose();
  }
  process.exit(130);
}

async function stopDeviceRunSessionCreatedAfterCancelAsync(
  graphqlClient: ExpoGraphqlClient,
  deviceRunSessionId: string
): Promise<void> {
  const spinner = ora(
    `Stopping simulator session ${deviceRunSessionId}, which the request created after Ctrl+C`
  ).start();
  const stopped = await ensureDeviceRunSessionStoppedSafelyAsync(
    graphqlClient,
    deviceRunSessionId,
    DeviceRunSessionClientStopReason.UserStopped
  );
  if (stopped) {
    spinner.succeed(`Simulator session ${deviceRunSessionId} stopped`);
  } else {
    spinner.fail(
      `Could not confirm the simulator session was stopped. Run \`eas simulator:stop --id ${deviceRunSessionId}\` to terminate it and avoid unexpected charges.`
    );
  }
}

/**
 * Clears the dotenv file of a session that stopped before it was ready, so that
 * `eas simulator:exec` does not report the session as still starting. A failure only warns, so
 * that the caller can still throw the error that stopped the session.
 */
async function resetUnreadySimulatorEnvAsync(
  projectDir: string,
  deviceRunSessionId: string
): Promise<void> {
  try {
    await resetSimulatorEnvAsync(projectDir, deviceRunSessionId);
  } catch (error) {
    Log.warn(
      `The session stopped, but ${getSimulatorEnvFilePath(projectDir)} could not be cleaned up: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

async function resetSimulatorEnvVerboseAsync(
  projectDir: string,
  deviceRunSessionId: string
): Promise<void> {
  try {
    await resetSimulatorEnvAsync(projectDir, deviceRunSessionId);
  } catch (err) {
    Log.error(`Failed to clean up ${SIMULATOR_DOTENV_FILE_NAME}`);
    throw err;
  }
}

async function ensureDeviceRunSessionStoppedSafelyAsync(
  graphqlClient: ExpoGraphqlClient,
  deviceRunSessionId: string,
  reason: DeviceRunSessionClientStopReason | undefined
): Promise<boolean> {
  try {
    await DeviceRunSessionMutation.ensureDeviceRunSessionStoppedAsync(
      graphqlClient,
      deviceRunSessionId,
      reason
    );
    return true;
  } catch (err) {
    // Cleanup is best-effort; surface the failure but don't mask the original error.
    Log.warn(
      `Failed to stop simulator session ${deviceRunSessionId}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return false;
  }
}

/**
 * How long Ctrl+C waits for analytics to flush. The analytics client has no request timeout, so
 * without a limit a hung network would make Ctrl+C look ignored.
 */
const CANCEL_FLUSH_TIMEOUT_MS = 1_000;

/**
 * How long Ctrl+C then waits for the create request. The server can still create the session after
 * the client stops waiting, and nothing else stops that session before its maximum duration.
 */
const CANCEL_CREATE_WAIT_MS = 5_000;

const SESSION_MAY_BE_RUNNING_WARNING =
  'A simulator session may still be running. Run `eas simulator:list` to check for a running session, and `eas simulator:stop --id <id>` to stop it.';

class SimulatorRequestCancelledError extends Error {}

/**
 * Runs the create request and logs the client-side funnel events around it: "request sent" before
 * it leaves, "request cancelled" on Ctrl+C before an answer, and "request failed" when no answer
 * arrives. "Request cancelled" means the client stopped waiting; the server can still create the
 * session. So Ctrl+C stops the spinner, flushes analytics, and waits a bounded time for the
 * request: a session that comes back goes to `stopCreatedAsync`, and otherwise the user is told how
 * to check for one. Then it exits with 130, like the session's own Ctrl+C handler: going through
 * the command's error handling would print the exit as an error and report it to Sentry. A second
 * Ctrl+C exits at once.
 */
async function withSimulatorRequestAnalyticsAsync<T>(
  analytics: AnalyticsWithOrchestration,
  properties: AnalyticsEventProperties,
  spinner: Ora,
  createAsync: () => Promise<T>,
  stopCreatedAsync: (created: T) => Promise<void>
): Promise<T> {
  let cancelRequested = false;
  let onSigint: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    onSigint = () => {
      if (cancelRequested) {
        Log.warn(SESSION_MAY_BE_RUNNING_WARNING);
        process.exit(130);
      }
      cancelRequested = true;
      reject(new SimulatorRequestCancelledError());
    };
  });
  process.on('SIGINT', onSigint!);
  analytics.logEvent(SimulatorEvent.REQUEST_SENT, properties);
  let createPromise: Promise<T> | undefined;
  try {
    createPromise = createAsync();
    return await Promise.race([createPromise, cancelled]);
  } catch (error) {
    if (error instanceof SimulatorRequestCancelledError) {
      analytics.logEvent(SimulatorEvent.REQUEST_CANCELLED, { ...properties, reason: 'user_abort' });
      spinner.fail('Simulator session request canceled');
      const flushTimeout = new AbortController();
      await Promise.race([
        analytics.flushAsync(),
        sleepAsync(CANCEL_FLUSH_TIMEOUT_MS, flushTimeout.signal),
      ]);
      flushTimeout.abort();
      await stopSessionCreatedAfterCancelAsync(createPromise, stopCreatedAsync);
      process.exit(130);
    }
    const reason = simulatorRequestFailureReason(error);
    if (reason) {
      analytics.logEvent(SimulatorEvent.REQUEST_FAILED, { ...properties, reason });
    }
    throw error;
  } finally {
    process.removeListener('SIGINT', onSigint!);
  }
}

async function stopSessionCreatedAfterCancelAsync<T>(
  createPromise: Promise<T> | undefined,
  stopCreatedAsync: (created: T) => Promise<void>
): Promise<void> {
  if (!createPromise) {
    // Ctrl+C came before the request was sent, so no session can have been created.
    return;
  }
  Log.log(
    `Waiting up to ${CANCEL_CREATE_WAIT_MS / 1_000} seconds for the request to finish, so a session it created can be stopped. Press Ctrl+C again to exit now.`
  );
  const waitTimeout = new AbortController();
  const created = await Promise.race([
    createPromise.then(
      value => ({ value }),
      () => undefined
    ),
    sleepAsync(CANCEL_CREATE_WAIT_MS, waitTimeout.signal).then(() => undefined),
  ]);
  waitTimeout.abort();
  if (created) {
    await stopCreatedAsync(created.value);
  } else {
    Log.warn(SESSION_MAY_BE_RUNNING_WARNING);
  }
}

async function agentIdentityInputAsync(): Promise<{ agentId?: string; agentSessionId?: string }> {
  if (await isAnalyticsOptedOutAsync()) {
    return {};
  }
  const agent = getAgentTelemetryContext();
  if (!agent) {
    return {};
  }
  return { agentId: agent.id, ...(agent.sessionId ? { agentSessionId: agent.sessionId } : {}) };
}
