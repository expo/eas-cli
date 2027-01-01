import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { IosSimulatorUtils } from '../../../utils/IosSimulatorUtils';
import { writeLocalEgressHandoffAsync } from '../localEgress';
import {
  EGRESS_GUARD_LOG_ENV,
  EGRESS_GUARD_MODE_ENV,
  GuardEventRelay,
  GuardLogTailer,
  buildGuardLaunchdEnvironment,
  installLocalEgressGuardAsync,
  mergeGuardCoverageSamples,
  parseGuardCoverage,
  parseGuardLogLine,
  rebindLocalEgressGuardRelays,
  resolveEgressGuardLibraryAsync,
  resolveLocalEgressBootEnvironmentAsync,
  resolveLocalEgressServeSimBootEnvironmentAsync,
  startLocalEgressGuardRelayAsync,
  stopLocalEgressGuardRelaysAsync,
  verifyLocalEgressGuardAsync,
} from '../localEgressGuard';

jest.mock('@expo/turtle-spawn');
jest.mock('../../../utils/IosSimulatorUtils', () => ({
  IosSimulatorUtils: { setLaunchdEnvironmentAsync: jest.fn() },
}));

const mockedSetEnv = jest.mocked(IosSimulatorUtils.setLaunchdEnvironmentAsync);
const mockedSpawn = jest.mocked(spawn);

function createLogger(): bunyan & { lines: { level: string; msg: string }[] } {
  const lines: { level: string; msg: string }[] = [];
  const record = (level: string) => (a: unknown, b?: unknown) =>
    lines.push({ level, msg: typeof a === 'string' ? a : String(b) });
  return { info: record('info'), warn: record('warn'), debug: record('debug'), lines } as any;
}

const handoff = { url: 'https://egress.example', token: 'pw', fingerprint: 'fp=', port: 8899 };

describe(buildGuardLaunchdEnvironment, () => {
  it('inserts the library and passes the log path and mode', () => {
    expect(
      buildGuardLaunchdEnvironment({
        libraryPath: '/w/bin/egress-guard.dylib',
        logPath: '/tmp/guard.log',
        mode: 'block',
      })
    ).toEqual({
      DYLD_INSERT_LIBRARIES: '/w/bin/egress-guard.dylib',
      [EGRESS_GUARD_LOG_ENV]: '/tmp/guard.log',
      [EGRESS_GUARD_MODE_ENV]: 'block',
    });
  });
});

describe(parseGuardLogLine, () => {
  it('parses a blocked event with callers', () => {
    expect(
      parseGuardLogLine(
        'eas-egress-guard\tMyApp\t4242\tconnect\tblocked\t93.184.216.34:443\tNetwork,CFNetwork,MyApp'
      )
    ).toEqual({
      process: 'MyApp',
      pid: 4242,
      function: 'connect',
      action: 'blocked',
      peer: '93.184.216.34:443',
      callers: ['Network', 'CFNetwork', 'MyApp'],
    });
  });

  it('parses a logged event without callers and IPv6 peers', () => {
    expect(
      parseGuardLogLine('eas-egress-guard\tdaemon\t7\tsendto\tlogged\t[2606:4700::1]:53\t')
    ).toEqual({
      process: 'daemon',
      pid: 7,
      function: 'sendto',
      action: 'logged',
      peer: '[2606:4700::1]:53',
      callers: [],
    });
  });

  it('ignores lines that are not guard events', () => {
    expect(parseGuardLogLine('')).toBeNull();
    expect(parseGuardLogLine('something else\ta\tb')).toBeNull();
    expect(
      parseGuardLogLine('eas-egress-guard\tMyApp\tnot-a-pid\tconnect\tblocked\t1.1.1.1:443\t')
    ).toBeNull();
    expect(
      parseGuardLogLine('eas-egress-guard\tMyApp\t1\tconnect\tmaybe\t1.1.1.1:443\t')
    ).toBeNull();
  });
});

describe(GuardEventRelay, () => {
  const blocked = (process: string, peer: string, pid = 1) => ({
    process,
    pid,
    function: 'connect',
    action: 'blocked' as const,
    peer,
    callers: ['Network', 'CFNetwork'],
  });

  it('logs the first sighting of a process and destination, then only counts', () => {
    const logger = createLogger();
    const relay = new GuardEventRelay(logger);
    relay.handle(blocked('MyApp', '1.1.1.1:443'));
    relay.handle(blocked('MyApp', '1.1.1.1:443', 2));
    relay.handle(blocked('MyApp', '2.2.2.2:443'));
    expect(logger.lines.map(l => l.msg)).toEqual([
      expect.stringContaining(
        'refused connect from MyApp (pid 1) to 1.1.1.1:443; callers: Network, CFNetwork'
      ),
      expect.stringContaining('refused connect from MyApp (pid 1) to 2.2.2.2:443'),
    ]);
    expect(relay.summary()).toEqual({ blocked: 3, logged: 0, distinct: 2, suppressed: 0 });
  });

  it('omits the pid when the source has none and appends a note', () => {
    const logger = createLogger();
    const relay = new GuardEventRelay(logger);
    relay.handle({
      process: 'Android emulator',
      pid: null,
      function: 'udp',
      action: 'blocked',
      peer: '142.250.152.94:443',
      callers: [],
      note: 'QUIC',
    });
    expect(logger.lines.map(l => l.msg)).toEqual([
      'Local egress guard: refused udp from Android emulator to 142.250.152.94:443 (QUIC)',
    ]);
  });

  it('words observed events differently and stops logging past the limit', () => {
    const logger = createLogger();
    const relay = new GuardEventRelay(logger, /* limit */ 1);
    relay.handle({ ...blocked('MyApp', '1.1.1.1:443'), action: 'logged' });
    relay.handle({ ...blocked('MyApp', '2.2.2.2:443'), action: 'logged' });
    expect(logger.lines).toHaveLength(1);
    expect(logger.lines[0].msg).toContain('observed connect from MyApp');
    expect(relay.summary()).toEqual({ blocked: 0, logged: 2, distinct: 2, suppressed: 1 });
  });

  it('explains a process that filled its table instead of counting it as a destination', () => {
    const logger = createLogger();
    const relay = new GuardEventRelay(logger);
    relay.handle(blocked('MyApp', '1.1.1.1:443'));
    relay.handle({
      ...blocked('MyApp', '128 distinct destinations'),
      function: 'overflow',
      callers: [],
    });
    expect(logger.lines.at(-1)?.msg).toContain(
      'MyApp (pid 1) reached the limit of 128 distinct destinations listed per process; further distinct destinations from it are refused but not listed'
    );
    expect(relay.summary()).toEqual({ blocked: 1, logged: 0, distinct: 1, suppressed: 0 });
  });

  it('ignores the self-check probe, which trips the guard on purpose', () => {
    const logger = createLogger();
    const relay = new GuardEventRelay(logger);
    relay.handle(blocked('egress-guard-check', '192.0.2.1:9'));
    expect(logger.lines).toHaveLength(0);
    expect(relay.summary()).toEqual({ blocked: 0, logged: 0, distinct: 0, suppressed: 0 });
  });

  it('writes a summary line', () => {
    const logger = createLogger();
    const relay = new GuardEventRelay(logger);
    relay.handle(blocked('MyApp', '1.1.1.1:443'));
    relay.handle(blocked('MyApp', '1.1.1.1:443'));
    relay.handle(blocked('daemon', '3.3.3.3:443', 9));
    relay.logSummary();
    expect(logger.lines.at(-1)?.msg).toContain(
      'refused 3 connection attempt(s) to 2 distinct destination(s) from 2 process(es)'
    );
  });
});

describe(GuardLogTailer, () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-tailer-'));
  });
  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  it('delivers whole lines as they are appended, keeps partial lines, and survives truncation', async () => {
    const file = path.join(dir, 'guard.log');
    const lines: string[] = [];
    const tailer = new GuardLogTailer({ path: file, onLine: l => lines.push(l), intervalMs: 20 });
    tailer.start();
    await sleep(50); // file does not exist yet; must not throw
    await fs.promises.writeFile(file, 'first\nsecond\npart', 'utf8');
    await sleep(80);
    expect(lines).toEqual(['first', 'second']);
    await fs.promises.appendFile(file, 'ial\n', 'utf8');
    await sleep(80);
    expect(lines).toEqual(['first', 'second', 'partial']);
    await fs.promises.writeFile(file, 'after-truncate\n', 'utf8');
    await sleep(80);
    expect(lines).toEqual(['first', 'second', 'partial', 'after-truncate']);
    await tailer.stopAsync();
    await fs.promises.appendFile(file, 'late\n', 'utf8');
    await sleep(60);
    expect(lines).not.toContain('late');
  });

  it('flushes what is already in the file when stopped', async () => {
    const file = path.join(dir, 'guard.log');
    const lines: string[] = [];
    const tailer = new GuardLogTailer({
      path: file,
      onLine: l => lines.push(l),
      intervalMs: 10_000,
    });
    tailer.start();
    await fs.promises.writeFile(file, 'only\n', 'utf8');
    await tailer.stopAsync();
    expect(lines).toEqual(['only']);
  });
});

describe(resolveEgressGuardLibraryAsync, () => {
  it('returns null when the library is not built', async () => {
    await expect(
      resolveEgressGuardLibraryAsync(path.join(os.tmpdir(), 'no-such-dir'))
    ).resolves.toBeNull();
  });

  it('returns the packaged path when present', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-bin-'));
    const lib = path.join(dir, 'egress-guard.dylib');
    await fs.promises.writeFile(lib, '');
    await expect(resolveEgressGuardLibraryAsync(dir)).resolves.toBe(lib);
    await fs.promises.rm(dir, { recursive: true, force: true });
  });
});

describe(installLocalEgressGuardAsync, () => {
  let dir: string;
  let logger: ReturnType<typeof createLogger>;
  beforeEach(async () => {
    mockedSetEnv.mockReset();
    mockedSetEnv.mockResolvedValue(undefined);
    mockedSpawn.mockReset();
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as any);
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-install-'));
    logger = createLogger();
  });
  afterEach(async () => {
    await stopLocalEgressGuardRelaysAsync(logger);
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  it('does nothing without a local egress session', async () => {
    await expect(
      installLocalEgressGuardAsync({
        udid: 'u' as any,
        env: process.env,
        logger,
        handoffPath: path.join(dir, 'missing.json'),
        libraryPath: path.join(dir, 'egress-guard.dylib'),
        logPath: path.join(dir, 'guard.log'),
      })
    ).resolves.toBe(false);
    expect(mockedSetEnv).not.toHaveBeenCalled();
  });

  it('fails the session when the library is not available', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    await expect(
      installLocalEgressGuardAsync({
        udid: 'u' as any,
        env: process.env,
        logger,
        handoffPath,
        libraryPath: null,
        logPath: path.join(dir, 'guard.log'),
      })
    ).rejects.toThrow(SystemError);
    expect(mockedSetEnv).not.toHaveBeenCalled();
  });

  it('logs the simulator processes that were already running and are not covered', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    const libraryPath = path.join(dir, 'egress-guard.dylib');
    await fs.promises.writeFile(libraryPath, '');
    mockedSpawn.mockResolvedValue({
      stdout: [
        '    1     0 /sbin/launchd',
        ' 4000     1 /Library/Developer/CoreSimulator/Volumes/iOS/Runtimes/x/sbin/launchd_sim',
        ' 4001  4000 /Library/Developer/CoreSimulator/Volumes/iOS/Runtimes/x/System/Library/CoreServices/SpringBoard.app/SpringBoard',
        ' 4002  4000 /Library/Developer/CoreSimulator/Volumes/iOS/Runtimes/x/usr/libexec/backboardd',
        ' 3758     1 node',
      ].join('\n'),
      stderr: '',
    } as any);

    await installLocalEgressGuardAsync({
      udid: 'u' as any,
      env: process.env,
      logger,
      handoffPath,
      libraryPath,
      logPath: path.join(dir, 'guard.log'),
    });

    expect(
      logger.lines.some(l =>
        /2 simulator process\(es\) were already running .* not covered by it: SpringBoard, backboardd\./.test(
          l.msg
        )
      )
    ).toBe(true);
  });

  it('sets the launchd environment, creates the log file, and relays events into the session log', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    const libraryPath = path.join(dir, 'egress-guard.dylib');
    await fs.promises.writeFile(libraryPath, '');
    const logPath = path.join(dir, 'guard.log');

    await expect(
      installLocalEgressGuardAsync({
        udid: 'u' as any,
        env: process.env,
        logger,
        handoffPath,
        libraryPath,
        logPath,
        mode: 'block',
        tailIntervalMs: 20,
      })
    ).resolves.toBe(true);

    expect(mockedSetEnv).toHaveBeenCalledWith({
      udid: 'u',
      env: process.env,
      variables: buildGuardLaunchdEnvironment({ libraryPath, logPath, mode: 'block' }),
    });
    expect(fs.existsSync(logPath)).toBe(true);
    expect(logger.lines.some(l => /guard installed/.test(l.msg) && /block/.test(l.msg))).toBe(true);

    await fs.promises.appendFile(
      logPath,
      'eas-egress-guard\tMyApp\t4242\tconnect\tblocked\t1.1.1.1:443\tNetwork\n'
    );
    await sleep(80);
    expect(
      logger.lines.some(l =>
        /refused connect from MyApp \(pid 4242\) to 1\.1\.1\.1:443/.test(l.msg)
      )
    ).toBe(true);

    await stopLocalEgressGuardRelaysAsync(logger);
    expect(logger.lines.at(-1)?.msg).toContain('refused 1 connection attempt(s)');
  });

  it('attributes later events and the summary to a rebound logger', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    const libraryPath = path.join(dir, 'egress-guard.dylib');
    await fs.promises.writeFile(libraryPath, '');
    const logPath = path.join(dir, 'guard.log');
    await installLocalEgressGuardAsync({
      udid: 'u' as any,
      env: process.env,
      logger,
      handoffPath,
      libraryPath,
      logPath,
      tailIntervalMs: 20,
    });

    const sessionLogger = createLogger();
    rebindLocalEgressGuardRelays(sessionLogger);
    await fs.promises.appendFile(
      logPath,
      'eas-egress-guard\tMyApp\t4242\tconnect\tblocked\t1.1.1.1:443\tNetwork\n'
    );
    await sleep(80);
    expect(sessionLogger.lines.some(l => /refused connect from MyApp/.test(l.msg))).toBe(true);
    expect(logger.lines.some(l => /refused connect from MyApp/.test(l.msg))).toBe(false);

    await stopLocalEgressGuardRelaysAsync(logger);
    expect(sessionLogger.lines.at(-1)?.msg).toContain('refused 1 connection attempt(s)');
  });

  it('still installs the guard when its event log cannot be created', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    const libraryPath = path.join(dir, 'egress-guard.dylib');
    const blockedDirectory = path.join(dir, 'not-a-directory');
    await fs.promises.writeFile(blockedDirectory, 'file');
    await expect(
      installLocalEgressGuardAsync({
        udid: 'u' as any,
        env: process.env,
        logger,
        handoffPath,
        libraryPath,
        logPath: path.join(blockedDirectory, 'guard.log'),
      })
    ).resolves.toBe(true);
    expect(mockedSetEnv).toHaveBeenCalledWith({
      udid: 'u',
      env: process.env,
      variables: buildGuardLaunchdEnvironment({
        libraryPath,
        logPath: path.join(blockedDirectory, 'guard.log'),
        mode: 'block',
      }),
    });
    expect(
      logger.lines.some(
        line => line.level === 'warn' && line.msg.includes('They are still refused.')
      )
    ).toBe(true);
  });

  it('fails the session when launchctl fails', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    const libraryPath = path.join(dir, 'egress-guard.dylib');
    await fs.promises.writeFile(libraryPath, '');
    mockedSetEnv.mockRejectedValue(new Error('launchctl failed'));

    await expect(
      installLocalEgressGuardAsync({
        udid: 'u' as any,
        env: process.env,
        logger,
        handoffPath,
        libraryPath,
        logPath: path.join(dir, 'guard.log'),
      })
    ).rejects.toThrow(/Could not install the local egress guard/);
  });
});

describe(resolveLocalEgressBootEnvironmentAsync, () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-bootenv-'));
  });
  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  it('returns null without a local egress session', async () => {
    await expect(
      resolveLocalEgressBootEnvironmentAsync({ handoffPath: path.join(dir, 'missing.json') })
    ).resolves.toBeNull();
  });

  it('fails when the guard library is not available', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    await expect(
      resolveLocalEgressBootEnvironmentAsync({ handoffPath, libraryPath: null })
    ).rejects.toThrow(SystemError);
  });

  it('combines the guard variables with the proxy variables for the handoff port', async () => {
    const handoffPath = path.join(dir, 'handoff.json');
    await writeLocalEgressHandoffAsync({ ...handoff, port: 8899 }, handoffPath);
    await expect(
      resolveLocalEgressBootEnvironmentAsync({
        handoffPath,
        libraryPath: '/w/bin/egress-guard.dylib',
        logPath: '/tmp/guard.log',
        mode: 'block',
      })
    ).resolves.toEqual({
      DYLD_INSERT_LIBRARIES: '/w/bin/egress-guard.dylib',
      [EGRESS_GUARD_LOG_ENV]: '/tmp/guard.log',
      [EGRESS_GUARD_MODE_ENV]: 'block',
      http_proxy: 'http://127.0.0.1:8899',
      https_proxy: 'http://127.0.0.1:8899',
      HTTP_PROXY: 'http://127.0.0.1:8899',
      HTTPS_PROXY: 'http://127.0.0.1:8899',
      grpc_proxy: 'http://127.0.0.1:8899',
      no_proxy: 'localhost,127.0.0.1,::1',
      NO_PROXY: 'localhost,127.0.0.1,::1',
    });
  });
});

describe(resolveLocalEgressServeSimBootEnvironmentAsync, () => {
  let dir: string;
  let handoffPath: string;
  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-serve-sim-'));
    handoffPath = path.join(dir, 'handoff.json');
  });
  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  it('does not require the guard or check for an ordinary session', async () => {
    await expect(
      resolveLocalEgressServeSimBootEnvironmentAsync({
        handoffPath,
        libraryPath: null,
        checkPath: null,
      })
    ).resolves.toBeNull();
  });

  it('requires both packaged files before handing startup to serve-sim', async () => {
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    await expect(
      resolveLocalEgressServeSimBootEnvironmentAsync({ handoffPath, libraryPath: null })
    ).rejects.toThrow('missing bin/egress-guard.dylib');
    await expect(
      resolveLocalEgressServeSimBootEnvironmentAsync({
        handoffPath,
        libraryPath: '/w/bin/egress-guard.dylib',
        checkPath: null,
      })
    ).rejects.toThrow('missing bin/egress-guard-check');
  });

  it('passes the additional dylib and prefixed child variables without host DYLD injection', async () => {
    await writeLocalEgressHandoffAsync(handoff, handoffPath);
    const bootEnv = await resolveLocalEgressServeSimBootEnvironmentAsync({
      handoffPath,
      libraryPath: '/w/bin/egress-guard.dylib',
      checkPath: '/w/bin/egress-guard-check',
      logPath: '/tmp/guard.log',
    });
    expect(bootEnv).toEqual({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
      SIMCTL_CHILD_EAS_EGRESS_GUARD_LOG: '/tmp/guard.log',
      SIMCTL_CHILD_EAS_EGRESS_GUARD_MODE: 'block',
      SIMCTL_CHILD_http_proxy: 'http://127.0.0.1:8899',
      SIMCTL_CHILD_https_proxy: 'http://127.0.0.1:8899',
      SIMCTL_CHILD_HTTP_PROXY: 'http://127.0.0.1:8899',
      SIMCTL_CHILD_HTTPS_PROXY: 'http://127.0.0.1:8899',
      SIMCTL_CHILD_grpc_proxy: 'http://127.0.0.1:8899',
      SIMCTL_CHILD_no_proxy: 'localhost,127.0.0.1,::1',
      SIMCTL_CHILD_NO_PROXY: 'localhost,127.0.0.1,::1',
    });
  });
});

describe(startLocalEgressGuardRelayAsync, () => {
  it('excludes just the startup probes from reports and counts', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-relay-'));
    const logPath = path.join(dir, 'guard.log');
    const logger = createLogger();
    const startup = 'eas-egress-guard\tlinux-run\t101\tconnect\tblocked\t192.0.2.1:443\t';
    const app = startup.replace('\t101\t', '\t102\t');
    const otherApp = startup.replace('\t101\t', '\t103\t');
    try {
      await fs.promises.writeFile(logPath, `${startup}\n${app}\n${otherApp}\n`);
      await startLocalEgressGuardRelayAsync({
        logger,
        logPath,
        skipLines: [startup],
        dedupeByPid: true,
      });
      await stopLocalEgressGuardRelaysAsync(logger);
      expect(logger.lines.map(line => line.msg)).toEqual([
        'Local egress guard: refused connect from linux-run (pid 102) to 192.0.2.1:443',
        'Local egress guard: refused connect from linux-run (pid 103) to 192.0.2.1:443',
        'Local egress guard: refused 2 connection attempt(s) to 1 distinct destination(s) from 2 process(es).',
      ]);
    } finally {
      await stopLocalEgressGuardRelaysAsync(logger);
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it('does not register the tailer when log acquisition crosses cancellation and cleanup', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-relay-'));
    const logPath = path.join(dir, 'guard.log');
    const logger = createLogger();
    const controller = new AbortController();
    const reason = new Error('device session stopped');
    const append = jest.spyOn(fs.promises, 'appendFile').mockImplementationOnce(async () => {
      controller.abort(reason);
      await stopLocalEgressGuardRelaysAsync(logger);
    });
    try {
      await expect(
        startLocalEgressGuardRelayAsync({ logger, logPath, signal: controller.signal })
      ).rejects.toBe(reason);
      await stopLocalEgressGuardRelaysAsync(logger);
      expect(logger.lines).toHaveLength(0);
    } finally {
      append.mockRestore();
      await stopLocalEgressGuardRelaysAsync(logger);
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it('relays boot events once after repeated starts without changing Simulator state', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'guard-relay-'));
    const logPath = path.join(dir, 'guard.log');
    const logger = createLogger();
    mockedSetEnv.mockClear();
    await fs.promises.writeFile(
      logPath,
      'eas-egress-guard\tSpringBoard\t4001\tconnect\tblocked\t1.1.1.1:443\tNetwork\n'
    );
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      await startLocalEgressGuardRelayAsync({ logger, logPath, tailIntervalMs: 5 });
      await startLocalEgressGuardRelayAsync({ logger, logPath, tailIntervalMs: 5 });
      await fs.promises.appendFile(
        logPath,
        'eas-egress-guard\tMyApp\t4002\tconnect\tblocked\t1.1.1.1:443\tNetwork\n'
      );
      await jest.advanceTimersByTimeAsync(20);
      await stopLocalEgressGuardRelaysAsync(logger);
      expect(mockedSetEnv).not.toHaveBeenCalled();
      expect(
        logger.lines.filter(line => /refused connect from SpringBoard/.test(line.msg))
      ).toHaveLength(1);
      expect(logger.lines.filter(line => /refused connect from MyApp/.test(line.msg))).toHaveLength(
        1
      );
      expect(logger.lines.at(-1)?.msg).toContain('refused 2 connection attempt(s)');
    } finally {
      await stopLocalEgressGuardRelaysAsync(logger);
      jest.clearAllTimers();
      jest.useRealTimers();
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });
});

describe(parseGuardCoverage, () => {
  const ps = [
    '    1     0 /sbin/launchd',
    ' 4000     1 /Runtimes/x/sbin/launchd_sim',
    ' 4001  4000 /Runtimes/x/System/Library/CoreServices/SpringBoard.app/SpringBoard',
    ' 4002  4000 /Runtimes/x/usr/libexec/backboardd',
    ' 4003  4001 /Containers/Bundle/Application/1/Expo Go.app/Expo Go',
    ' 3758     1 node',
  ].join('\n');
  const lsof = [
    'p4001',
    'n/Runtimes/x/System/Library/CoreServices/SpringBoard.app/SpringBoard',
    'n/usr/lib/dyld',
    'p4003',
    'n/Containers/Bundle/Application/1/Expo Go.app/Expo Go',
    'n/Users/expo/build-tools/bin/egress-guard.dylib',
    'p3758',
    'n/usr/local/bin/node',
  ].join('\n');

  it('splits simulator processes by whether the guard library is mapped', () => {
    expect(parseGuardCoverage(ps, lsof)).toEqual({
      covered: ['Expo Go'],
      uncovered: ['SpringBoard', 'backboardd'],
      uncoveredPids: [4001, 4002],
    });
  });

  it('only keeps processes uncovered in both samples, so exec-in-progress ones drop out', () => {
    const first = parseGuardCoverage(ps, lsof);
    const secondPs = ps + '\n 4009  4000 /Runtimes/x/usr/libexec/newlystarted';
    const second = parseGuardCoverage(
      secondPs,
      lsof + '\np4002\nn/Users/expo/bin/egress-guard.dylib'
    );
    expect(mergeGuardCoverageSamples(first, second)).toEqual({
      covered: ['Expo Go', 'backboardd'],
      uncovered: ['SpringBoard'],
      uncoveredPids: [4001],
    });
  });

  it("ignores launchd's exec trampoline, which has nothing mapped yet", () => {
    const withTrampoline = ps + '\n 4004  4000 /Runtimes/x/usr/libexec/xpcproxy_sim';
    expect(parseGuardCoverage(withTrampoline, lsof).uncovered).toEqual([
      'SpringBoard',
      'backboardd',
    ]);
  });
});

describe(verifyLocalEgressGuardAsync, () => {
  let logger: ReturnType<typeof createLogger>;
  beforeEach(() => {
    mockedSpawn.mockReset();
    logger = createLogger();
  });

  it('runs the packaged self-check inside the simulator and logs its verdict', async () => {
    mockedSpawn
      .mockResolvedValueOnce({
        stdout: 'egress-guard-check: guard loaded; non-loopback connections are refused\n',
        stderr: '',
      } as any)
      .mockResolvedValue({ stdout: '', stderr: '' } as any);

    await verifyLocalEgressGuardAsync({
      udid: 'u' as any,
      env: process.env,
      logger,
      checkPath: '/w/bin/egress-guard-check',
    });

    expect(mockedSpawn).toHaveBeenCalledWith(
      'xcrun',
      ['simctl', 'spawn', 'u', '/w/bin/egress-guard-check', '--mode', 'block'],
      expect.objectContaining({ stdio: 'pipe' })
    );
    expect(
      logger.lines.some(l =>
        /verified in the Simulator: egress-guard-check: guard loaded/.test(l.msg)
      )
    ).toBe(true);
  });

  it('fails the session with the self-check output when the check fails', async () => {
    mockedSpawn.mockRejectedValue(
      Object.assign(new Error('exited with non-zero code: 2'), {
        status: 2,
        stdout: 'egress-guard-check: the guard library is not loaded in this process\n',
        stderr: '',
      })
    );

    await expect(
      verifyLocalEgressGuardAsync({
        udid: 'u' as any,
        env: process.env,
        logger,
        checkPath: '/w/bin/egress-guard-check',
      })
    ).rejects.toThrow(/not in effect .*\(exit 2\).*guard library is not loaded/);
  });

  it('fails the session when the self-check binary is missing', async () => {
    await expect(
      verifyLocalEgressGuardAsync({ udid: 'u' as any, env: process.env, logger, checkPath: null })
    ).rejects.toThrow(/self-check is not available/);
    expect(mockedSpawn).not.toHaveBeenCalled();
  });
});
