import spawn from '@expo/turtle-spawn';
import { vol } from 'memfs';
import { SystemError } from '@expo/eas-build-job';
import { createHash } from 'node:crypto';

import { createMockLogger } from '../../../__tests__/utils/logger';
import {
  type AndroidDeviceName,
  AndroidEmulatorExitedError,
  AndroidEmulatorUtils,
  type AndroidVirtualDeviceName,
} from '../../../utils/AndroidEmulatorUtils';
import { AndroidEmulatorLogRing } from '../../../utils/androidEmulatorLogCapture';
import {
  BAKED_SNAPSHOT_MANIFEST_PATH,
  type BakedSnapshotRequest,
  type BakedSnapshotWorkerState,
  FORCE_COLD_BOOT_ENV,
  bootFromBakedSnapshotAsync,
  findBakedSnapshotAsync,
  logBakedSnapshotOutcome,
  matchBakedSnapshot,
} from '../androidBakedSnapshot';

jest.mock('@expo/turtle-spawn', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const mockedSpawn = jest.mocked(spawn);

const HOME = '/home/expo';
const SDK = '/home/expo/Android/Sdk';
const DEVICE_NAME = 'EasAndroidDevice01' as AndroidVirtualDeviceName;
const AVD_DIRECTORY = `${HOME}/.android/avd/${DEVICE_NAME}.avd`;
const SYSTEM_IMAGE = 'system-images;android-35;google_apis;x86_64';
const CPU_VENDOR = 'GenuineIntel';
const CPU_MODEL = 'Intel(R) Xeon(R) Platinum 8481C CPU @ 2.70GHz';
const SESSION_ENV = { HOME, ANDROID_HOME: SDK, DEVICE_RUN_SESSION_ID: 'session' };
const EMULATOR_BANNER = 'Android emulator version 37.2.13.0 (build_id 16740729) (CL:N/A)\n';
/** The hardware-qemu.ini values that the bake records, from its emulator on its host. */
const EFFECTIVE_HARDWARE = {
  'hw.cpu.ncore': '4',
  'hw.ramSize': '4096',
  'vm.heapSize': '576',
  'hw.lcd.width': '720',
  'hw.lcd.height': '1600',
  'hw.lcd.density': '300',
  'hw.gpu.mode': 'lavapipe',
};

function createHardwareQemuIni(hardware: Record<string, string> = EFFECTIVE_HARDWARE): string {
  return `hw.cpu.arch = x86_64\n${Object.entries(hardware)
    .map(([key, value]) => `${key} = ${value}`)
    .join('\n')}\n`;
}

/** The worker's commands: `emulator -version` and the guest clock (`adb shell date`). */
function mockCommands({
  banner = EMULATOR_BANNER,
  clockOffsetSeconds = 0,
  onClock,
}: { banner?: string | null; clockOffsetSeconds?: number; onClock?: () => void } = {}): void {
  mockedSpawn.mockImplementation(((command: string, args: string[]) => {
    if (command === `${SDK}/emulator/emulator` && args[0] === '-version') {
      return banner === null
        ? Promise.reject(new Error('emulator: not found'))
        : Promise.resolve({ stdout: banner, stderr: '' });
    }
    if (command === 'adb' && args.includes('date')) {
      onClock?.();
      return Promise.resolve({
        stdout: `${Math.floor(Date.now() / 1000 + clockOffsetSeconds)}\n`,
        stderr: '',
      });
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  }) as any);
}

/** The request of a default Medium Phone device session, as the worker gets it from www. */
function createRequest(overrides: Partial<BakedSnapshotRequest> = {}): BakedSnapshotRequest {
  return {
    deviceName: DEVICE_NAME,
    deviceIdentifier: 'medium_phone' as AndroidDeviceName,
    systemImagePackage: SYSTEM_IMAGE,
    lcdWidth: 720,
    lcdHeight: 1600,
    lcdDensity: 300,
    logSources: ['emulator-output'],
    emulatorCaptureRequested: false,
    hasLocalEgress: false,
    env: { ...SESSION_ENV },
    ...overrides,
  };
}

/** A config.ini as the bake leaves it: avdmanager's file plus the worker's edits. */
function createBakedConfigIni(): string {
  const avdmanagerConfigIni = [
    'hw.device.name=medium_phone',
    'hw.lcd.density=420',
    'hw.lcd.height=2400',
    'hw.lcd.width=1080',
    'hw.ramSize=2G',
    `image.sysdir.1=system-images/android-35/google_apis/x86_64/`,
    'vm.heapSize=228M',
    '',
  ].join('\n');
  return AndroidEmulatorUtils.applyAvdConfigEdits(avdmanagerConfigIni, {
    systemImagePackage: SYSTEM_IMAGE,
    lcdWidth: 720,
    lcdHeight: 1600,
    lcdDensity: 300,
    env: SESSION_ENV,
  });
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Shaped like the manifest of the android-device-snapshot role, schema version 1. */
function createManifest(configIni: string): Record<string, any> {
  return {
    schemaVersion: 1,
    createdAt: '2026-12-10T17:14:01Z',
    profile: 'medium_phone',
    user: 'expo',
    home: HOME,
    androidHome: SDK,
    avd: {
      name: DEVICE_NAME,
      dir: AVD_DIRECTORY,
      ini: `${HOME}/.android/avd/${DEVICE_NAME}.ini`,
      deviceIdentifier: 'medium_phone',
      systemImagePackage: SYSTEM_IMAGE,
      lcd: { width: '720', height: '1600', density: '300' },
      ramSize: '4096',
      configIniSha256: sha256(configIni),
      effectiveHardware: EFFECTIVE_HARDWARE,
    },
    snapshot: { name: 'default_boot', bytes: 3_986_296_069 },
    launch: {
      saveArgs: ['-no-window', '-no-snapshot-load'],
      restoreArgs: [
        '-no-window',
        '-no-boot-anim',
        '-writable-system',
        '-noaudio',
        '-no-snapshot-save',
        '-avd',
        DEVICE_NAME,
        '-accel',
        'on',
      ],
      restoreEnv: { ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL: '1' },
    },
    emulator: { version: '37.2.13.0', buildId: '16740729', revision: '37.2.13' },
    systemImage: { package: SYSTEM_IMAGE, revision: '9', guestSdk: '35' },
    host: { cpuVendor: CPU_VENDOR, cpuModel: CPU_MODEL, machineType: 'c3-highcpu-22' },
  };
}

/** A VM made from an image that ships the snapshot. */
function createBakedVm({
  configIni = createBakedConfigIni(),
  manifest = createManifest(configIni),
}: { configIni?: string; manifest?: Record<string, any> } = {}): void {
  vol.fromJSON({
    [BAKED_SNAPSHOT_MANIFEST_PATH]: JSON.stringify(manifest),
    [`${AVD_DIRECTORY}/config.ini`]: configIni,
    [`${AVD_DIRECTORY}/snapshots/default_boot/snapshot.pb`]: 'snapshot',
    [`${AVD_DIRECTORY}/snapshots/default_boot/ram.bin`]: 'ram',
    // The bake's copy. The emulator writes it again at each start.
    [`${AVD_DIRECTORY}/hardware-qemu.ini`]: createHardwareQemuIni(),
    [`${HOME}/.android/avd/${DEVICE_NAME}.ini`]: `avd.ini.encoding=UTF-8\npath=${AVD_DIRECTORY}\npath.rel=avd/${DEVICE_NAME}.avd\n`,
    [`${SDK}/system-images/android-35/google_apis/x86_64/source.properties`]:
      'Pkg.Desc=Google APIs Intel x86_64 Atom System Image\nPkg.Revision=9\n',
    '/proc/cpuinfo': `processor\t: 0\nvendor_id\t: ${CPU_VENDOR}\nmodel name\t: ${CPU_MODEL}\n`,
  });
}

describe('baked Quick Boot snapshot', () => {
  const workerAndroidHome = process.env.ANDROID_HOME;
  const workerForceColdBoot = process.env[FORCE_COLD_BOOT_ENV];

  beforeEach(() => {
    // startAsync starts the emulator of the worker's own SDK.
    process.env.ANDROID_HOME = SDK;
    delete process.env[FORCE_COLD_BOOT_ENV];
    mockCommands();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.ANDROID_HOME = workerAndroidHome;
    if (workerForceColdBoot === undefined) {
      delete process.env[FORCE_COLD_BOOT_ENV];
    } else {
      process.env[FORCE_COLD_BOOT_ENV] = workerForceColdBoot;
    }
  });

  describe(matchBakedSnapshot, () => {
    const configIni = createBakedConfigIni();
    const manifest = createManifest(configIni) as any;
    const matchingWorker: BakedSnapshotWorkerState = {
      avdName: DEVICE_NAME,
      deviceIdentifier: 'medium_phone',
      systemImagePackage: SYSTEM_IMAGE,
      lcd: '720x1600 at 300 dpi',
      ramSize: '4096',
      home: HOME,
      avdDirectory: AVD_DIRECTORY,
      avdIniPath: AVD_DIRECTORY,
      androidSdkRoots: [SDK],
      unsupportedEnvVars: [],
      emulatorArgs: manifest.launch.restoreArgs,
      emulatorEnv: { ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL: '1' },
      emulatorBuild: '37.2.13.0 (build_id 16740729)',
      systemImageRevision: '9',
      cpu: `${CPU_VENDOR} ${CPU_MODEL}`,
      configIniSha256: sha256(configIni),
      configIniChanges: [],
      hasSnapshotFiles: true,
    };

    it('matches the worker state that the snapshot was made for', () => {
      expect(matchBakedSnapshot(manifest, matchingWorker)).toBeUndefined();
    });

    it.each<[string, Partial<BakedSnapshotWorkerState>]>([
      ['AVD name', { avdName: 'EasAndroidDevice02' }],
      ['device profile', { deviceIdentifier: 'pixel_9_pro_fold' }],
      ['device profile', { deviceIdentifier: null }],
      [
        'system image package',
        { systemImagePackage: 'system-images;android-36;google_apis;x86_64' },
      ],
      ['screen', { lcd: 'not set' }],
      ['hw.ramSize', { ramSize: '2048' }],
      ['HOME', { home: '/root' }],
      ['AVD directory', { avdDirectory: '/root/.android/avd/EasAndroidDevice01.avd' }],
      [`AVD path in ${DEVICE_NAME}.ini`, { avdIniPath: `${HOME}/.android/avd/Other.avd` }],
      [`AVD path in ${DEVICE_NAME}.ini`, { avdIniPath: null }],
      ['Android SDK', { androidSdkRoots: [SDK, '/opt/android-sdk'] }],
      ['environment variables of the launch', { unsupportedEnvVars: ['ADB_SERVER_SOCKET'] }],
      ['config.ini keys that the worker would change', { configIniChanges: ['vm.heapSize'] }],
      ['config.ini sha256', { configIniSha256: sha256('edited') }],
      ['config.ini sha256', { configIniSha256: null }],
      ['baked snapshot files', { hasSnapshotFiles: false }],
      [
        'emulator arguments',
        {
          emulatorArgs: [
            ...manifest.launch.restoreArgs.slice(0, 5),
            '-logcat',
            '*:v',
            '-logcat-output',
            '/tmp/logcat.log',
            ...manifest.launch.restoreArgs.slice(5),
          ],
        },
      ],
      ['emulator arguments', { emulatorArgs: [...manifest.launch.restoreArgs, '-gpu', 'host'] }],
      ['emulator environment', { emulatorEnv: {} }],
      ['emulator build', { emulatorBuild: '37.2.13.0 (build_id 16999999)' }],
      ['emulator build', { emulatorBuild: null }],
      ['system image revision', { systemImageRevision: '10' }],
      ['host CPU', { cpu: 'AuthenticAMD AMD EPYC 9B14' }],
    ])('cold boots on a mismatch in %s', (what, change) => {
      expect(matchBakedSnapshot(manifest, { ...matchingWorker, ...change })).toEqual(
        expect.stringContaining(`mismatch in ${what} (the session needs `)
      );
    });
  });

  describe(findBakedSnapshotAsync, () => {
    it('returns the manifest for the request that the snapshot was made for', async () => {
      createBakedVm();

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        manifest: expect.objectContaining({
          schemaVersion: 1,
          avd: expect.objectContaining({ deviceIdentifier: 'medium_phone' }),
        }),
      });
    });

    it.each([
      ['the kill switch in the job env', { env: { ...SESSION_ENV, [FORCE_COLD_BOOT_ENV]: '1' } }],
      [
        'the kill switch in the job env',
        { env: { ...SESSION_ENV, [FORCE_COLD_BOOT_ENV]: 'true' } },
      ],
      [
        'the device-logcat log source (-logcat)',
        { logSources: ['emulator-output', 'device-logcat'] as const },
      ],
      ['a requested emulator capture', { emulatorCaptureRequested: true }],
      ['local egress', { hasLocalEgress: true }],
    ])('cold boots without reading the manifest for %s', async (_, change) => {
      const readFile = jest.spyOn(jest.requireMock('node:fs').promises, 'readFile');

      const found = await findBakedSnapshotAsync(createRequest(change));

      expect(found).toEqual({ reason: expect.any(String) });
      expect(readFile).not.toHaveBeenCalled();
    });

    it('cold boots when the worker sets the kill switch', async () => {
      createBakedVm();
      process.env[FORCE_COLD_BOOT_ENV] = '1';

      await expect(findBakedSnapshotAsync(createRequest())).resolves.toEqual({
        reason: `$${FORCE_COLD_BOOT_ENV} is set`,
      });
    });

    it('cold boots on an image without a snapshot', async () => {
      await expect(findBakedSnapshotAsync(createRequest())).resolves.toEqual({
        reason: `this image has no baked snapshot (no ${BAKED_SNAPSHOT_MANIFEST_PATH})`,
      });
    });

    it('cold boots when the manifest is not JSON', async () => {
      createBakedVm();
      vol.writeFileSync(BAKED_SNAPSHOT_MANIFEST_PATH, '{"schemaVersion": 1,');

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason: expect.stringContaining(`${BAKED_SNAPSHOT_MANIFEST_PATH} cannot be read: `),
      });
    });

    it.each([
      ['an unknown schema version', (manifest: any) => ({ ...manifest, schemaVersion: 2 })],
      ['no schema version', ({ schemaVersion: _, ...manifest }: any) => manifest],
      ['a missing field', ({ launch: _, ...manifest }: any) => manifest],
      [
        'a field of another type',
        (manifest: any) => ({ ...manifest, avd: { ...manifest.avd, lcd: { width: 720 } } }),
      ],
      [
        'another snapshot name',
        (manifest: any) => ({ ...manifest, snapshot: { name: 'other_snapshot' } }),
      ],
      [
        'no emulator build ID',
        (manifest: any) => ({
          ...manifest,
          emulator: { version: '37.2.13.0', revision: '37.2.13' },
        }),
      ],
      [
        'no effective hardware',
        ({ avd: { effectiveHardware: _, ...avd }, ...manifest }: any) => ({ ...manifest, avd }),
      ],
    ])('cold boots for a manifest with %s', async (_, change) => {
      const configIni = createBakedConfigIni();
      createBakedVm({ configIni, manifest: change(createManifest(configIni)) });

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason: expect.stringContaining(
          `${BAKED_SNAPSHOT_MANIFEST_PATH} is not a schema version 1 manifest (`
        ),
      });
    });

    it('cold boots another device profile', async () => {
      createBakedVm();

      const found = await findBakedSnapshotAsync(
        createRequest({
          deviceIdentifier: 'pixel_9_pro_fold' as AndroidDeviceName,
          lcdWidth: undefined,
          lcdHeight: undefined,
          lcdDensity: undefined,
        })
      );

      expect(found).toEqual({
        reason:
          'mismatch in device profile (the session needs "pixel_9_pro_fold", the snapshot has "medium_phone")',
      });
    });

    it('cold boots another screen of the same profile', async () => {
      createBakedVm();

      const found = await findBakedSnapshotAsync(createRequest({ lcdDensity: 262 }));

      expect(found).toEqual({
        reason:
          'mismatch in screen (the session needs "720x1600 at 262 dpi", the snapshot has "720x1600 at 300 dpi")',
      });
    });

    it('matches with the env of a session job on EAS', async () => {
      createBakedVm();

      const found = await findBakedSnapshotAsync(
        createRequest({
          env: {
            ...SESSION_ENV,
            ANDROID_SDK_ROOT: SDK,
            ANDROID_NDK_HOME: `${SDK}/ndk/27.1.12297006`,
            ANDROID_EMULATOR_ADJUST_ANIMATION_SCALE: 'false',
            PATH: '/usr/local/bin:/usr/bin',
            EAS_BUILD_PLATFORM: 'android',
          },
        })
      );

      expect(found).toEqual({ manifest: expect.objectContaining({ schemaVersion: 1 }) });
    });

    it.each([
      // Move the AVD.
      'ANDROID_AVD_HOME',
      'ANDROID_EMULATOR_HOME',
      // Change config.ini or the emulator arguments.
      'ANDROID_EMULATOR_EXTRA_CONFIG',
      'ANDROID_EMULATOR_EXTRA_ARGS',
      // Select another adb server.
      'ANDROID_ADB_SERVER_PORT',
      'ADB_SERVER_SOCKET',
      // Replace the guest network check.
      'ANDROID_EMULATOR_NETWORK_READY_COMMAND',
      // Load other libraries.
      'LD_PRELOAD',
      'LD_LIBRARY_PATH',
      'QEMU_AUDIO_DRV',
    ])('cold boots when the job env sets %s', async name => {
      createBakedVm();

      const found = await findBakedSnapshotAsync(
        createRequest({ env: { ...SESSION_ENV, [name]: 'value' } })
      );

      expect(found).toEqual({
        reason: `mismatch in environment variables of the launch (the session needs ["${name}"], the snapshot has [])`,
      });
    });

    it('cold boots when the AVD .ini points the emulator at another AVD', async () => {
      createBakedVm();
      vol.writeFileSync(
        `${HOME}/.android/avd/${DEVICE_NAME}.ini`,
        `path=${HOME}/.android/avd/Other.avd\npath.rel=avd/Other.avd\n`
      );

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason: `mismatch in AVD path in ${DEVICE_NAME}.ini (the session needs "${HOME}/.android/avd/Other.avd", the snapshot has "${AVD_DIRECTORY}")`,
      });
    });

    it('cold boots without the AVD .ini', async () => {
      createBakedVm();
      vol.rmSync(`${HOME}/.android/avd/${DEVICE_NAME}.ini`);

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason: expect.stringMatching(
          /^mismatch in AVD path in EasAndroidDevice01\.ini \(the session needs null,/
        ),
      });
    });

    it('matches an AVD .ini path that resolves to the baked AVD', async () => {
      createBakedVm();
      vol.writeFileSync(
        `${HOME}/.android/avd/${DEVICE_NAME}.ini`,
        `path=${HOME}/.android/avd/../avd/${DEVICE_NAME}.avd\n`
      );

      await expect(findBakedSnapshotAsync(createRequest())).resolves.toEqual({
        manifest: expect.anything(),
      });
    });

    it('asks the emulator binary of the worker for its build', async () => {
      createBakedVm();

      await findBakedSnapshotAsync(createRequest());

      expect(mockedSpawn).toHaveBeenCalledWith(
        `${SDK}/emulator/emulator`,
        ['-version'],
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    it('cold boots when the emulator binary is another build of the same version', async () => {
      createBakedVm();
      mockCommands({
        banner: 'Android emulator version 37.2.13.0 (build_id 16999999) (CL:N/A)\n',
      });

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason:
          'mismatch in emulator build (the session needs "37.2.13.0 (build_id 16999999)", the snapshot has "37.2.13.0 (build_id 16740729)")',
      });
    });

    it('cold boots when emulator -version fails', async () => {
      createBakedVm();
      mockCommands({ banner: null });

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason: expect.stringMatching(/^mismatch in emulator build \(the session needs null,/),
      });
    });

    it('cold boots when the worker would write another config.ini value', async () => {
      // As if the bake ran an older worker that set hw.ramSize=2048.
      const configIni = `${createBakedConfigIni()}\nhw.ramSize=2048\n`;
      createBakedVm({ configIni });

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason:
          'mismatch in config.ini keys that the worker would change (the session needs ["hw.ramSize"], the snapshot has [])',
      });
    });

    it('cold boots when config.ini changed after the bake', async () => {
      const configIni = createBakedConfigIni();
      createBakedVm({ configIni, manifest: createManifest(configIni) });
      vol.writeFileSync(`${AVD_DIRECTORY}/config.ini`, `${configIni}\nhw.gpu.mode=host\n`);

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason: expect.stringMatching(/^mismatch in config\.ini sha256 \(/),
      });
    });

    it('cold boots when the snapshot files are missing', async () => {
      createBakedVm();
      vol.rmSync(`${AVD_DIRECTORY}/snapshots`, { recursive: true });

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({
        reason: 'mismatch in baked snapshot files (the session needs false, the snapshot has true)',
      });
    });

    it('cold boots on another host CPU', async () => {
      createBakedVm();
      vol.writeFileSync(
        '/proc/cpuinfo',
        'processor\t: 0\nvendor_id\t: AuthenticAMD\nmodel name\t: AMD EPYC 9B14\n'
      );

      const found = await findBakedSnapshotAsync(createRequest());

      expect(found).toEqual({ reason: expect.stringMatching(/^mismatch in host CPU \(/) });
    });
  });

  describe(bootFromBakedSnapshotAsync, () => {
    const SERIAL_ID = 'emulator-5554';

    /** A fake emulator process. A kill ends it on the next tick, unless `exitsOnKill` is false. */
    function createEmulator({ exitsOnKill = true }: { exitsOnKill?: boolean } = {}) {
      let resolveExit!: () => void;
      const onExit = jest.fn();
      const emulatorPromise = new Promise(resolve => {
        resolveExit = () => {
          onExit();
          resolve({ stdout: '', stderr: '' });
        };
      }) as any;
      const child = {
        exitCode: null as number | null,
        signalCode: null as string | null,
        kill: jest.fn((signal: string) => {
          if (exitsOnKill) {
            setTimeout(() => {
              child.signalCode = signal;
              resolveExit();
            }, 0);
          }
          return true;
        }),
      };
      emulatorPromise.child = child;
      return { serialId: SERIAL_ID as any, emulatorPromise, child, kill: child.kill, onExit };
    }

    /** startAsync spawns the emulator, which prints this output, and returns it. */
    function mockStart(emulator: ReturnType<typeof createEmulator>, output = LOADED_OUTPUT) {
      return jest
        .spyOn(AndroidEmulatorUtils, 'startAsync')
        .mockImplementation(async ({ onOutput, onSpawn }) => {
          onSpawn?.(emulator.emulatorPromise);
          onOutput?.(output);
          return emulator;
        });
    }

    function bootAsync(overrides: Partial<Parameters<typeof bootFromBakedSnapshotAsync>[0]> = {}) {
      return bootFromBakedSnapshotAsync({
        deviceName: DEVICE_NAME,
        env: { ...SESSION_ENV },
        effectiveHardware: EFFECTIVE_HARDWARE,
        logcatDirectory: '/tmp/logcat',
        logCapture: new AndroidEmulatorLogRing({ sources: ['emulator-output'] }),
        logger: createMockLogger(),
        ...overrides,
      });
    }

    /** Like the real wait: it never ends while the emulator runs, and fails when it exits. */
    function mockWaitUntilEmulatorExits(): void {
      jest
        .spyOn(AndroidEmulatorUtils, 'waitForReadyAsync')
        .mockImplementation(async ({ emulatorPromise }) => {
          await emulatorPromise;
          throw new Error('Android emulator exited.');
        });
    }

    const LOADED_OUTPUT =
      "INFO         | Loading snapshot 'default_boot'...\n" +
      "INFO         | Successfully loaded snapshot 'default_boot' using 1697 ms\n";

    beforeEach(() => {
      createBakedVm();
      jest.spyOn(AndroidEmulatorUtils, 'expectExit').mockImplementation(() => {});
    });

    it('starts the baked AVD once and keeps it after the snapshot loads', async () => {
      const emulator = createEmulator();
      const startAsync = jest
        .spyOn(AndroidEmulatorUtils, 'startAsync')
        .mockImplementation(async ({ onOutput }) => {
          onOutput?.(LOADED_OUTPUT);
          return emulator;
        });
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);
      const prepareAsync = jest.fn().mockResolvedValue(undefined);

      const result = await bootAsync({ prepareAsync });

      expect(result).toEqual({
        started: true,
        serialId: SERIAL_ID,
        emulatorPromise: emulator.emulatorPromise,
        outcome: {
          attempted: true,
          loaded: true,
          fellBack: false,
          loadMs: 1697,
          readyMs: expect.any(Number),
        },
      });
      expect(startAsync).toHaveBeenCalledTimes(1);
      expect(startAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          deviceName: DEVICE_NAME,
          signal: expect.any(AbortSignal),
          onOutput: expect.any(Function),
        })
      );
      expect(mockedSpawn).toHaveBeenCalledWith(
        'adb',
        ['-s', SERIAL_ID, 'shell', 'date', '+%s'],
        expect.anything()
      );
      expect(prepareAsync).toHaveBeenCalledWith(SERIAL_ID);
      expect(emulator.kill).not.toHaveBeenCalled();
      expect(vol.existsSync(`${AVD_DIRECTORY}/snapshots/default_boot/snapshot.pb`)).toBe(true);
    });

    it('stops the emulator and deletes the baked AVD when the emulator does not load the snapshot', async () => {
      const emulator = createEmulator();
      jest.spyOn(AndroidEmulatorUtils, 'startAsync').mockImplementation(async ({ onOutput }) => {
        onOutput?.(
          "INFO         | Loading snapshot 'default_boot'...\n" +
            "WARNING      | Failed to load snapshot 'default_boot'\n" +
            'USER_INFO    | The emulator is starting from scratch. Reason: different AVD configuration\n'
        );
        return emulator;
      });
      // A cold boot of the baked AVD would take long. The attempt does not wait for it.
      mockWaitUntilEmulatorExits();

      const result = await bootAsync();

      expect(result).toEqual({
        started: false,
        outcome: {
          attempted: true,
          loaded: false,
          fellBack: true,
          reason: "the emulator did not load it: Failed to load snapshot 'default_boot'",
          readyMs: expect.any(Number),
        },
      });
      expect(AndroidEmulatorUtils.expectExit).toHaveBeenCalledWith({ serialId: SERIAL_ID });
      expect(emulator.kill).toHaveBeenCalledWith('SIGKILL');
      expect(vol.existsSync(AVD_DIRECTORY)).toBe(false);
      expect(vol.existsSync(`${HOME}/.android/avd/${DEVICE_NAME}.ini`)).toBe(false);
    });

    it('gives up at the deadline and stops the emulator', async () => {
      const emulator = createEmulator();
      jest.spyOn(AndroidEmulatorUtils, 'startAsync').mockImplementation(async ({ onOutput }) => {
        onOutput?.("INFO         | Loading snapshot 'default_boot'...\n");
        return emulator;
      });
      mockWaitUntilEmulatorExits();

      const result = await bootAsync({ timeoutMs: 100 });

      expect(result).toEqual({
        started: false,
        outcome: expect.objectContaining({
          attempted: true,
          fellBack: true,
          reason: 'it did not finish in 0.1 s',
        }),
      });
      expect(emulator.kill).toHaveBeenCalledWith('SIGKILL');
      expect(vol.existsSync(AVD_DIRECTORY)).toBe(false);
    });

    it('aborts the serial wait of startAsync at the deadline', async () => {
      let startSignal: AbortSignal | undefined;
      jest.spyOn(AndroidEmulatorUtils, 'startAsync').mockImplementation(
        ({ signal }) =>
          new Promise((_, reject) => {
            startSignal = signal;
            signal?.addEventListener('abort', () => reject(new Error('serial wait aborted')));
          })
      );

      const result = await bootAsync({ timeoutMs: 100 });

      expect(startSignal?.aborted).toBe(true);
      expect(result.outcome).toEqual(
        expect.objectContaining({ fellBack: true, reason: 'it did not finish in 0.1 s' })
      );
      expect(vol.existsSync(AVD_DIRECTORY)).toBe(false);
    });

    it('stops an emulator that startAsync returns after the deadline', async () => {
      const emulator = createEmulator();
      // startAsync has passed its serial wait, so the abort no longer reaches it.
      jest
        .spyOn(AndroidEmulatorUtils, 'startAsync')
        .mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(emulator), 200)));

      const result = await bootAsync({ timeoutMs: 100 });

      expect(result.outcome).toEqual(
        expect.objectContaining({ fellBack: true, reason: 'it did not finish in 0.1 s' })
      );
      expect(AndroidEmulatorUtils.expectExit).toHaveBeenCalledWith({ serialId: SERIAL_ID });
      expect(emulator.kill).toHaveBeenCalledWith('SIGKILL');
      expect(vol.existsSync(AVD_DIRECTORY)).toBe(false);
    });

    it('falls back with the first line of the error when the emulator exits during the start', async () => {
      jest
        .spyOn(AndroidEmulatorUtils, 'startAsync')
        .mockRejectedValue(
          new AndroidEmulatorExitedError(
            'Android emulator exited prematurely during startup with exit code 1.\nFATAL | something',
            { exitCode: 1, signal: null, outputTail: 'FATAL | something', isRetryable: true }
          )
        );

      const result = await bootAsync();

      expect(result.outcome).toEqual(
        expect.objectContaining({
          fellBack: true,
          reason: 'Android emulator exited prematurely during startup with exit code 1',
        })
      );
      expect(vol.existsSync(AVD_DIRECTORY)).toBe(false);
    });

    it('falls back when the guest clock stays wrong until the deadline', async () => {
      mockCommands({ clockOffsetSeconds: -3_600 });
      const emulator = createEmulator();
      jest.spyOn(AndroidEmulatorUtils, 'startAsync').mockImplementation(async ({ onOutput }) => {
        onOutput?.(LOADED_OUTPUT);
        return emulator;
      });
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);

      const result = await bootAsync({ timeoutMs: 300 });

      expect(result.outcome).toEqual(
        expect.objectContaining({
          loaded: true,
          fellBack: true,
          reason: 'it did not finish in 0.3 s',
        })
      );
      expect(emulator.kill).toHaveBeenCalledWith('SIGKILL');
    });

    it('falls back when the caller setup of the ready emulator fails', async () => {
      const emulator = createEmulator();
      jest.spyOn(AndroidEmulatorUtils, 'startAsync').mockImplementation(async ({ onOutput }) => {
        onOutput?.(LOADED_OUTPUT);
        return emulator;
      });
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);

      const result = await bootAsync({
        prepareAsync: jest.fn().mockRejectedValue(new Error('settings put failed')),
      });

      expect(result.outcome).toEqual(
        expect.objectContaining({ fellBack: true, reason: 'settings put failed' })
      );
      expect(emulator.kill).toHaveBeenCalledWith('SIGKILL');
    });

    it('falls back when the emulator exits during the guest clock check', async () => {
      const emulator = createEmulator();
      let reportExit!: (exit: any) => void;
      jest
        .spyOn(AndroidEmulatorUtils, 'startAsync')
        .mockImplementation(async ({ onOutput, onSpawn, onUnexpectedExit }) => {
          reportExit = onUnexpectedExit!;
          onSpawn?.(emulator.emulatorPromise);
          onOutput?.(LOADED_OUTPUT);
          return emulator;
        });
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);
      // The clock command still gets a good answer while the emulator exits.
      mockCommands({
        onClock: () => {
          emulator.child.signalCode = 'SIGSEGV';
          reportExit({ emulator: SERIAL_ID, code: null, signal: 'SIGSEGV', exitedAt: new Date() });
        },
      });
      const onUnexpectedExit = jest.fn();

      const result = await bootAsync({ onUnexpectedExit });

      expect(result).toEqual({
        started: false,
        outcome: expect.objectContaining({
          loaded: true,
          fellBack: true,
          reason: 'the emulator exited (exit code: none, signal: SIGSEGV)',
        }),
      });
      // The session does not end: it cold boots.
      expect(onUnexpectedExit).not.toHaveBeenCalled();
      expect(vol.existsSync(AVD_DIRECTORY)).toBe(false);
    });

    it('does not hand off an emulator that exited after the last check', async () => {
      const emulator = createEmulator();
      mockStart(emulator);
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);

      const result = await bootAsync({
        // The process is gone, and its exit event has not come yet.
        prepareAsync: async () => {
          emulator.child.exitCode = 1;
        },
      });

      expect(result.outcome).toEqual(
        expect.objectContaining({
          fellBack: true,
          reason: 'the emulator exited after the last check',
        })
      );
    });

    it('reports an exit after the handoff to the caller', async () => {
      const emulator = createEmulator();
      let reportExit!: (exit: any) => void;
      jest
        .spyOn(AndroidEmulatorUtils, 'startAsync')
        .mockImplementation(async ({ onOutput, onSpawn, onUnexpectedExit }) => {
          reportExit = onUnexpectedExit!;
          onSpawn?.(emulator.emulatorPromise);
          onOutput?.(LOADED_OUTPUT);
          return emulator;
        });
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);
      const onUnexpectedExit = jest.fn();

      const result = await bootAsync({ onUnexpectedExit });
      reportExit({ emulator: SERIAL_ID });

      expect(result.started).toBe(true);
      expect(onUnexpectedExit).toHaveBeenCalledWith({ emulator: SERIAL_ID });
    });

    it('stops waiting for the load line at the deadline', async () => {
      const emulator = createEmulator();
      mockStart(emulator, "INFO         | Loading snapshot 'default_boot'...\n");
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);
      const startedAt = Date.now();

      const result = await bootAsync({ timeoutMs: 100 });

      expect(result.outcome).toEqual(
        expect.objectContaining({ fellBack: true, reason: 'it did not finish in 0.1 s' })
      );
      // Without the abort, the load line wait would take its full 3 s.
      expect(Date.now() - startedAt).toBeLessThan(2_000);
    });

    it('waits until the emulator process is gone before it deletes the baked AVD', async () => {
      const emulator = createEmulator();
      mockStart(emulator, "INFO         | Loading snapshot 'default_boot'...\n");
      mockWaitUntilEmulatorExits();
      const rm = jest.spyOn(jest.requireMock('node:fs').promises, 'rm');

      const result = await bootAsync({ timeoutMs: 100 });

      expect(result.outcome).toEqual(expect.objectContaining({ fellBack: true }));
      expect(emulator.onExit).toHaveBeenCalledTimes(1);
      expect(emulator.onExit.mock.invocationCallOrder[0]).toBeLessThan(
        rm.mock.invocationCallOrder[0]
      );
    });

    it('fails the session, and keeps the AVD, when the emulator does not stop', async () => {
      jest.useFakeTimers();
      try {
        const emulator = createEmulator({ exitsOnKill: false });
        mockStart(emulator, "INFO         | Loading snapshot 'default_boot'...\n");
        mockWaitUntilEmulatorExits();

        const result = bootAsync({ timeoutMs: 100 });
        const assertion = expect(result).rejects.toEqual(
          new SystemError(
            'The baked Quick Boot snapshot of EasAndroidDevice01 failed (it did not finish in 0.1 s), and the worker cannot cold boot EasAndroidDevice01 next to it: its emulator did not stop in 30.0 s'
          )
        );
        await jest.advanceTimersByTimeAsync(31_000);
        await assertion;

        expect(emulator.kill).toHaveBeenCalledWith('SIGKILL');
        expect(vol.existsSync(AVD_DIRECTORY)).toBe(true);
      } finally {
        jest.useRealTimers();
      }
    });

    it('fails the session when it cannot delete the baked AVD', async () => {
      jest.spyOn(AndroidEmulatorUtils, 'startAsync').mockRejectedValue(new Error('no serial'));
      jest
        .spyOn(jest.requireMock('node:fs').promises, 'rm')
        .mockRejectedValueOnce(new Error('EACCES: permission denied'));

      await expect(bootAsync()).rejects.toEqual(
        new SystemError(
          'The baked Quick Boot snapshot of EasAndroidDevice01 failed (no serial), and the worker cannot cold boot EasAndroidDevice01 next to it: EACCES: permission denied'
        )
      );
    });

    it('falls back when this launch of the emulator computes other hardware', async () => {
      vol.writeFileSync(
        `${AVD_DIRECTORY}/hardware-qemu.ini`,
        createHardwareQemuIni({ ...EFFECTIVE_HARDWARE, 'hw.cpu.ncore': '8' })
      );
      const emulator = createEmulator();
      mockStart(emulator);
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);

      const result = await bootAsync();

      expect(result.outcome).toEqual(
        expect.objectContaining({
          loaded: true,
          fellBack: true,
          reason:
            'mismatch in hw.cpu.ncore of hardware-qemu.ini (the emulator has "8", the snapshot has "4")',
        })
      );
    });

    it('falls back when the emulator did not write hardware-qemu.ini for this start', async () => {
      const bakedAt = new Date(Date.now() - 60 * 60 * 1_000);
      vol.utimesSync(`${AVD_DIRECTORY}/hardware-qemu.ini`, bakedAt, bakedAt);
      const emulator = createEmulator();
      mockStart(emulator);
      jest.spyOn(AndroidEmulatorUtils, 'waitForReadyAsync').mockResolvedValue(undefined);

      const result = await bootAsync();

      expect(result.outcome).toEqual(
        expect.objectContaining({
          fellBack: true,
          reason: `the emulator did not write ${AVD_DIRECTORY}/hardware-qemu.ini`,
        })
      );
    });
  });

  describe(logBakedSnapshotOutcome, () => {
    it('logs a fallback as one warning with the outcome as fields', () => {
      const logger = createMockLogger();
      const outcome = {
        attempted: true,
        loaded: false,
        fellBack: true,
        reason: 'it did not finish in 90.0 s',
        readyMs: 90_000,
      };

      logBakedSnapshotOutcome(logger, DEVICE_NAME, outcome);

      expect(logger.warn).toHaveBeenCalledWith(
        { androidEmulatorBakedSnapshot: outcome },
        'The baked Quick Boot snapshot of EasAndroidDevice01 failed after 90.0 s: it did not finish in 90.0 s. Deleted the baked AVD. Cold booting EasAndroidDevice01.'
      );
    });
  });
});
