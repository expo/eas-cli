import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { Sentry } from '../../../sentry';
import {
  type HarvestedScreenshot,
  computePureFailureFlowNames,
  harvestFailureScreenshotsAsync,
  harvestMaestroRunnerFailureScreenshotsAsync,
  parseFailureScreenshotFilename,
  selectFailureScreenshots,
} from '../maestroScreenshots';

describe(harvestMaestroRunnerFailureScreenshotsAsync, () => {
  const logger = createMockLogger();
  let reportDirectory: string;
  let captureSpy: jest.SpiedFunction<typeof Sentry.capture>;

  beforeEach(async () => {
    reportDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'maestro-runner-harvest-test-'));
    await fs.mkdir(path.join(reportDirectory, 'flows'));
    await fs.mkdir(path.join(reportDirectory, 'assets', 'flow-000'), { recursive: true });
    captureSpy = jest.spyOn(Sentry, 'capture').mockImplementation(() => {});
  });

  afterEach(async () => {
    await fs.rm(reportDirectory, { recursive: true, force: true });
    captureSpy.mockRestore();
  });

  it('reads the failed command screenshot from a maestro-runner report bundle', async () => {
    const capturedSinceMs = Date.now() - 1_000;
    await fs.writeFile(
      path.join(reportDirectory, 'report.json'),
      JSON.stringify({
        flows: [
          {
            name: 'authentication/Login',
            status: 'failed',
            dataFile: 'flows/flow-000.json',
          },
        ],
      })
    );
    await fs.writeFile(
      path.join(reportDirectory, 'flows', 'flow-000.json'),
      JSON.stringify({
        commands: [
          {
            status: 'failed',
            artifacts: { screenshotAfter: 'assets/flow-000/cmd-001-after.png' },
          },
        ],
      })
    );
    const screenshotPath = path.join(reportDirectory, 'assets', 'flow-000', 'cmd-001-after.png');
    await fs.writeFile(screenshotPath, 'png');

    const shots = await harvestMaestroRunnerFailureScreenshotsAsync({
      reportDirectory,
      capturedSinceMs,
      attemptIndex: 1,
      logger,
    });

    expect(shots).toEqual([
      {
        fileAbsPath: screenshotPath,
        displayName: 'Failure Screenshot: authentication_Login (attempt 2)',
        metadata: {
          kind: 'maestro-test-screenshot',
          flowName: 'authentication_Login',
          attemptIndex: 1,
          capturedAtMs: expect.any(Number),
        },
      },
    ]);
  });

  it('rejects a screenshot path that resolves to the parent directory (exact "..")', async () => {
    await fs.writeFile(
      path.join(reportDirectory, 'report.json'),
      JSON.stringify({
        flows: [{ name: 'Login', status: 'failed', dataFile: 'flows/flow-000.json' }],
      })
    );
    await fs.writeFile(
      path.join(reportDirectory, 'flows', 'flow-000.json'),
      JSON.stringify({
        commands: [{ status: 'failed', artifacts: { screenshotAfter: '..' } }],
      })
    );

    await expect(
      harvestMaestroRunnerFailureScreenshotsAsync({
        reportDirectory,
        capturedSinceMs: 0,
        attemptIndex: 0,
        logger,
      })
    ).resolves.toEqual([]);
  });

  it('ignores passing flows and paths outside the report directory', async () => {
    await fs.writeFile(
      path.join(reportDirectory, 'report.json'),
      JSON.stringify({
        flows: [
          { name: 'Passing', status: 'passed', dataFile: 'flows/flow-000.json' },
          { name: 'Unsafe', status: 'failed', dataFile: '../outside.json' },
        ],
      })
    );

    await expect(
      harvestMaestroRunnerFailureScreenshotsAsync({
        reportDirectory,
        capturedSinceMs: 0,
        attemptIndex: 0,
        logger,
      })
    ).resolves.toEqual([]);
  });

  it.each([
    ['null', 'null'],
    ['a non-object flows value', JSON.stringify({ flows: 5 })],
    ['a null flow entry', JSON.stringify({ flows: [null] })],
  ])('reports to Sentry and returns [] when report.json is %s', async (_label, contents) => {
    await fs.writeFile(path.join(reportDirectory, 'report.json'), contents);

    await expect(
      harvestMaestroRunnerFailureScreenshotsAsync({
        reportDirectory,
        capturedSinceMs: 0,
        attemptIndex: 0,
        logger,
      })
    ).resolves.toEqual([]);
    expect(captureSpy).toHaveBeenCalledTimes(1);
  });

  it('returns [] without reporting to Sentry when report.json is not valid JSON', async () => {
    await fs.writeFile(path.join(reportDirectory, 'report.json'), 'not-json');

    await expect(
      harvestMaestroRunnerFailureScreenshotsAsync({
        reportDirectory,
        capturedSinceMs: 0,
        attemptIndex: 0,
        logger,
      })
    ).resolves.toEqual([]);
    expect(captureSpy).not.toHaveBeenCalled();
  });
});

describe(parseFailureScreenshotFilename, () => {
  it('parses a plain failure screenshot', () => {
    expect(parseFailureScreenshotFilename('screenshot-❌-1781186692250-(Login Flow).png')).toEqual({
      flowName: 'Login Flow',
      capturedAtMs: 1781186692250,
    });
  });

  it('parses a sharded failure screenshot', () => {
    expect(
      parseFailureScreenshotFilename('screenshot-shard-2-❌-1781186692250-(Login Flow).png')
    ).toEqual({
      flowName: 'Login Flow',
      capturedAtMs: 1781186692250,
    });
  });

  it('handles parentheses inside the flow name (right-to-left parse)', () => {
    expect(
      parseFailureScreenshotFilename('screenshot-❌-1781186692250-(Login (staging) Flow).png')
    ).toEqual({
      flowName: 'Login (staging) Flow',
      capturedAtMs: 1781186692250,
    });
  });

  it('rejects non-failure screenshots (✅, ⚠️) and unrelated files', () => {
    expect(
      parseFailureScreenshotFilename('screenshot-✅-1781186692250-(Login Flow).png')
    ).toBeNull();
    expect(parseFailureScreenshotFilename('commands-(Login Flow).json')).toBeNull();
    expect(parseFailureScreenshotFilename('android-maestro-junit-attempt-0.xml')).toBeNull();
  });
});

describe(harvestFailureScreenshotsAsync, () => {
  const logger = createMockLogger();
  let testsDirectory: string;

  beforeEach(async () => {
    testsDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'maestro-harvest-test-'));
  });

  afterEach(async () => {
    await fs.rm(testsDirectory, { recursive: true, force: true });
  });

  async function makeDebugDir(name: string, files: string[], mtimeMs: number): Promise<void> {
    const dir = path.join(testsDirectory, name);
    await fs.mkdir(dir);
    for (const file of files) {
      await fs.writeFile(path.join(dir, file), '');
    }
    const when = new Date(mtimeMs);
    await fs.utimes(dir, when, when);
  }

  it('returns shots from dirs modified at/after sinceMtimeMs, attributed to the attempt', async () => {
    const sinceMtimeMs = 1_000_000;
    await makeDebugDir(
      'attempt-dir',
      ['screenshot-❌-1781186692250-(Login Flow).png', 'commands.json'],
      sinceMtimeMs + 5_000
    );

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: sinceMtimeMs,
      attemptIndex: 1,
      failedFlowNames: new Set(),
      logger,
    });

    expect(shots).toEqual([
      {
        fileAbsPath: path.join(
          testsDirectory,
          'attempt-dir',
          'screenshot-❌-1781186692250-(Login Flow).png'
        ),
        displayName: 'Failure Screenshot: Login Flow (attempt 2)',
        metadata: {
          kind: 'maestro-test-screenshot',
          flowName: 'Login Flow',
          attemptIndex: 1,
          capturedAtMs: 1781186692250,
        },
      },
    ]);
  });

  it('ignores dirs older than sinceMtimeMs (previous attempts)', async () => {
    const sinceMtimeMs = 1_000_000;
    await makeDebugDir(
      'old-dir',
      ['screenshot-❌-1781186692250-(Old Flow).png'],
      sinceMtimeMs - 5_000
    );

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: sinceMtimeMs,
      attemptIndex: 0,
      failedFlowNames: new Set(),
      logger,
    });

    expect(shots).toEqual([]);
  });

  it('scans multiple new dirs (maestro <2.5.0 split-dir bug)', async () => {
    const sinceMtimeMs = 1_000_000;
    await makeDebugDir(
      'dir-a',
      [`screenshot-❌-${sinceMtimeMs + 100}-(Flow A).png`],
      sinceMtimeMs + 1_000
    );
    await makeDebugDir(
      'dir-b',
      [`screenshot-❌-${sinceMtimeMs + 200}-(Flow B).png`],
      sinceMtimeMs + 2_000
    );

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: sinceMtimeMs,
      attemptIndex: 0,
      failedFlowNames: new Set(),
      logger,
    });

    expect(shots.map(shot => shot.metadata.flowName).sort()).toEqual(['Flow A', 'Flow B']);
  });

  it('keeps the disk flow name (slashes already substituted) and strips the shard prefix', async () => {
    const sinceMtimeMs = 1_000_000;
    await makeDebugDir(
      'sharded-dir',
      ['screenshot-shard-3-❌-1781186692250-(Login_Sub Flow).png'],
      sinceMtimeMs + 1_000
    );

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: sinceMtimeMs,
      attemptIndex: 0,
      failedFlowNames: new Set(),
      logger,
    });

    expect(shots).toHaveLength(1);
    expect(shots[0].metadata.flowName).toBe('Login_Sub Flow');
  });

  it('ignores a stale screenshot whose capturedAtMs predates sinceMtimeMs (dir touched later)', async () => {
    const sinceMtimeMs = 1_000_000;
    // The dir mtime is AFTER this attempt started (so it passes the dir gate), but the
    // screenshot inside was captured BEFORE it — a prior attempt's shot in a dir touched later.
    await makeDebugDir(
      'touched-dir',
      ['screenshot-❌-999000-(Stale Flow).png'],
      sinceMtimeMs + 5_000
    );

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: sinceMtimeMs,
      attemptIndex: 1,
      failedFlowNames: new Set(),
      logger,
    });

    expect(shots).toEqual([]);
  });

  it('logs and returns [] when the tests dir cannot be read', async () => {
    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory: path.join(testsDirectory, 'does-not-exist'),
      capturedSinceMs: 0,
      attemptIndex: 0,
      failedFlowNames: new Set(),
      logger,
    });

    expect(shots).toEqual([]);
  });

  // --- Maestro >= 2.7.0 bundle layout: <session>/<flow>[-shard-N]/screenshots/step-<NNN>-<slug>.png ---

  async function makeBundle(args: {
    sessionDir: string;
    flowDir: string;
    stepFiles: { name: string; mtimeMs: number }[];
    sessionDirMtimeMs: number;
  }): Promise<void> {
    const sessionDir = path.join(testsDirectory, args.sessionDir);
    const screenshotsDir = path.join(sessionDir, args.flowDir, 'screenshots');
    await fs.mkdir(screenshotsDir, { recursive: true });
    for (const { name, mtimeMs } of args.stepFiles) {
      const filePath = path.join(screenshotsDir, name);
      await fs.writeFile(filePath, '');
      const when = new Date(mtimeMs);
      await fs.utimes(filePath, when, when);
    }
    const dirWhen = new Date(args.sessionDirMtimeMs);
    await fs.utimes(sessionDir, dirWhen, dirWhen);
  }

  it('picks the highest step-NNN screenshot in a failed flow bundle (mtime as capturedAtMs)', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: '2026-01-01_100000',
      flowDir: 'Login Flow',
      stepFiles: [
        { name: 'step-001-launchApp.png', mtimeMs: since + 1_000 },
        { name: 'step-003-assertVisible-Welcome.png', mtimeMs: since + 3_000 },
      ],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Login Flow']),
      logger,
    });

    expect(shots).toEqual([
      {
        fileAbsPath: path.join(
          testsDirectory,
          '2026-01-01_100000',
          'Login Flow',
          'screenshots',
          'step-003-assertVisible-Welcome.png'
        ),
        displayName: 'Failure Screenshot: Login Flow (attempt 1)',
        metadata: {
          kind: 'maestro-test-screenshot',
          flowName: 'Login Flow',
          attemptIndex: 0,
          capturedAtMs: since + 3_000,
        },
      },
    ]);
  });

  it('ignores final.png and non-step pngs in the bundle', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Flow',
      stepFiles: [
        { name: 'step-002-tapOn.png', mtimeMs: since + 2_000 },
        { name: 'final.png', mtimeMs: since + 9_000 },
      ],
      sessionDirMtimeMs: since + 9_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Flow']),
      logger,
    });

    expect(shots).toHaveLength(1);
    expect(shots[0].fileAbsPath.endsWith('step-002-tapOn.png')).toBe(true);
  });

  it('harvests only flows that JUnit reports as failed', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Failed Flow',
      stepFiles: [{ name: 'step-001-tapOn.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });
    // A passing flow can still leave a warned-step screenshot; it must not be harvested.
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Passed Flow',
      stepFiles: [{ name: 'step-001-assertVisible.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Failed Flow']),
      logger,
    });

    expect(shots.map(shot => shot.metadata.flowName)).toEqual(['Failed Flow']);
  });

  it('strips the -shard-N suffix to match the JUnit flow name', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Checkout-shard-2',
      stepFiles: [{ name: 'step-004-tapOn-Pay.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Checkout']),
      logger,
    });

    expect(shots).toHaveLength(1);
    expect(shots[0].metadata.flowName).toBe('Checkout');
  });

  it('resolves a combined shard + collision dir name to the flow', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Checkout-shard-2-3',
      stepFiles: [{ name: 'step-004-tapOn-Pay.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Checkout']),
      logger,
    });

    expect(shots).toHaveLength(1);
    expect(shots[0].metadata.flowName).toBe('Checkout');
  });

  it('normalizes / to _ when matching the bundle dir to the JUnit flow name', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'sub_Login',
      stepFiles: [{ name: 'step-002-tapOn.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['sub/Login']),
      logger,
    });

    expect(shots).toHaveLength(1);
    expect(shots[0].metadata.flowName).toBe('sub_Login');
  });

  it('skips a bundle whose dir name is ambiguous against the failed set', async () => {
    const since = 1_000_000;
    // 'foo-2' could be the literal flow 'foo-2' or a collision-suffixed 'foo' — unresolvable.
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'foo-2',
      stepFiles: [{ name: 'step-001-tapOn.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['foo', 'foo-2']),
      logger,
    });

    expect(shots).toEqual([]);
  });

  // The cut names and their hashes in this test and the next one are real output of Maestro 2.14.0.
  // So are the NFD dir names, on macOS with Java 17. Java on Linux keeps the form of the name.
  it.each([
    {
      case: 'a name one byte over the limit',
      flowName: 'e'.repeat(235),
      flowDir: `${'e'.repeat(234)}-3e0eac45`,
    },
    {
      case: 'a multi-byte character across the limit',
      flowName: `${'b'.repeat(232)}→tail`,
      flowDir: `${'b'.repeat(232)}-885ebd18`,
    },
    {
      case: 'shard and collision suffixes after the hash',
      flowName: 'a'.repeat(240),
      flowDir: `${'a'.repeat(234)}-9b304390-shard-2-2`,
    },
    {
      case: 'the full name that Maestro < 2.12.0 writes',
      flowName: 'a'.repeat(240),
      flowDir: 'a'.repeat(240),
    },
    {
      case: 'a dir in NFD',
      flowName: 'Caf\u00e9 login',
      flowDir: 'Cafe\u0301 login',
    },
    {
      case: 'a dir in NFD for a name over the limit',
      flowName: `\u00e9${'a'.repeat(233)}`,
      flowDir: `e\u0301${'a'.repeat(232)}-c684a899`,
    },
    {
      case: 'a flow name in NFD that is over the limit only in that form',
      flowName: `e\u0301${'a'.repeat(232)}`,
      flowDir: `e\u0301${'a'.repeat(231)}-5570823c`,
    },
    {
      case: 'a dir in NFC',
      flowName: 'Caf\u00e9 login',
      flowDir: 'Caf\u00e9 login',
    },
  ])('resolves a bundle dir to its flow name: $case', async ({ flowName, flowDir }) => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir,
      stepFiles: [{ name: 'step-004-tapOn-Pay.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set([flowName]),
      logger,
    });

    expect(shots.map(shot => shot.metadata.flowName)).toEqual([flowName]);
  });

  it('resolves two long flow names with the same first 234 bytes to their own bundle dirs', async () => {
    const since = 1_000_000;
    const prefix = 'a'.repeat(234);
    await makeBundle({
      sessionDir: 'session',
      flowDir: `${prefix}-9b304390`,
      stepFiles: [{ name: 'step-004-tapOn-Pay.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });
    await makeBundle({
      sessionDir: 'session',
      flowDir: `${prefix}-2d75947d`,
      stepFiles: [{ name: 'step-002-tapOn-Cart.png', mtimeMs: since + 2_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set([`${prefix}aaaaaa`, `${prefix}bbbbbb`]),
      logger,
    });

    expect(
      Object.fromEntries(
        shots.map(shot => [shot.metadata.flowName, path.basename(shot.fileAbsPath)])
      )
    ).toEqual({
      [`${prefix}aaaaaa`]: 'step-004-tapOn-Pay.png',
      [`${prefix}bbbbbb`]: 'step-002-tapOn-Cart.png',
    });
  });

  it('skips a step screenshot captured before capturedSinceMs (dir touched later)', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Flow',
      stepFiles: [{ name: 'step-001-tapOn.png', mtimeMs: since - 5_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Flow']),
      logger,
    });

    expect(shots).toEqual([]);
  });

  it('yields nothing for a failed flow whose screenshots dir is empty', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Flow',
      stepFiles: [],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Flow']),
      logger,
    });

    expect(shots).toEqual([]);
  });

  it('reduces two bundle dirs that resolve to the same flow to a single shot', async () => {
    const since = 1_000_000;
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Dup',
      stepFiles: [{ name: 'step-001-tapOn.png', mtimeMs: since + 1_000 }],
      sessionDirMtimeMs: since + 5_000,
    });
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Dup-2',
      stepFiles: [{ name: 'step-001-tapOn.png', mtimeMs: since + 2_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Dup']),
      logger,
    });

    expect(shots).toHaveLength(1);
    expect(shots[0].metadata.flowName).toBe('Dup');
  });

  it('collects both a legacy flat screenshot and a new-layout bundle in the same session dir', async () => {
    const since = 1_000_000;
    const sessionDir = path.join(testsDirectory, 'session');
    await fs.mkdir(sessionDir, { recursive: true });
    await fs.writeFile(
      path.join(sessionDir, `screenshot-❌-${since + 1_000}-(Legacy Flow).png`),
      ''
    );
    await makeBundle({
      sessionDir: 'session',
      flowDir: 'Bundle Flow',
      stepFiles: [{ name: 'step-002-tapOn.png', mtimeMs: since + 2_000 }],
      sessionDirMtimeMs: since + 5_000,
    });

    const shots = await harvestFailureScreenshotsAsync({
      testsDirectory,
      capturedSinceMs: since,
      attemptIndex: 0,
      failedFlowNames: new Set(['Bundle Flow']),
      logger,
    });

    expect(shots.map(shot => shot.metadata.flowName).sort()).toEqual([
      'Bundle Flow',
      'Legacy Flow',
    ]);
  });
});

describe(computePureFailureFlowNames, () => {
  it('classifies a flow that failed every attempt as pure', () => {
    const pure = computePureFailureFlowNames([
      { name: 'Login Flow', status: 'failed' },
      { name: 'Login Flow', status: 'failed' },
    ]);
    expect([...pure]).toEqual(['Login Flow']);
  });

  it('excludes a flaky flow (failed then passed)', () => {
    const pure = computePureFailureFlowNames([
      { name: 'Flaky Flow', status: 'failed' },
      { name: 'Flaky Flow', status: 'passed' },
    ]);
    expect(pure.size).toBe(0);
  });

  it('excludes a fail-pass-fail flow (it passed at some point)', () => {
    const pure = computePureFailureFlowNames([
      { name: 'FPF', status: 'failed' },
      { name: 'FPF', status: 'passed' },
      { name: 'FPF', status: 'failed' },
    ]);
    expect(pure.size).toBe(0);
  });

  it('excludes a flow that only passed', () => {
    expect(computePureFailureFlowNames([{ name: 'Happy', status: 'passed' }]).size).toBe(0);
  });

  it('normalizes the JUnit name to the screenshot form (/ -> _)', () => {
    const pure = computePureFailureFlowNames([{ name: 'sub/Login', status: 'failed' }]);
    expect([...pure]).toEqual(['sub_Login']);
  });

  it('excludes flows that collide only after / -> _ normalization (one failed, one passed)', () => {
    const pure = computePureFailureFlowNames([
      { name: 'sub/Login', status: 'failed' },
      { name: 'sub_Login', status: 'passed' },
    ]);
    expect(pure.size).toBe(0);
  });

  it('returns an empty set for no testcases', () => {
    expect(computePureFailureFlowNames([]).size).toBe(0);
  });
});

describe(selectFailureScreenshots, () => {
  function makeShot(flowName: string, attemptIndex: number): HarvestedScreenshot {
    return {
      fileAbsPath: `/tmp/${flowName}-${attemptIndex}.png`,
      displayName: `Failure Screenshot: ${flowName} (attempt ${attemptIndex + 1})`,
      metadata: {
        kind: 'maestro-test-screenshot',
        flowName,
        attemptIndex,
        capturedAtMs: 1_000 + attemptIndex,
      },
    };
  }

  it('keeps only the final attempt for a pure-failure flow', () => {
    const shots = [makeShot('Pure', 0), makeShot('Pure', 1), makeShot('Pure', 2)];
    const selected = selectFailureScreenshots(shots, new Set(['Pure']));
    expect(selected.map(shot => shot.metadata.attemptIndex)).toEqual([2]);
  });

  it('keeps every attempt for a flow not classified pure (flaky)', () => {
    const shots = [makeShot('Flaky', 0), makeShot('Flaky', 1)];
    const selected = selectFailureScreenshots(shots, new Set());
    expect(selected.map(shot => shot.metadata.attemptIndex)).toEqual([0, 1]);
  });

  it('reduces pure flows while preserving flaky flows and input order', () => {
    const shots = [
      makeShot('Pure', 0),
      makeShot('Flaky', 0),
      makeShot('Pure', 1),
      makeShot('Flaky', 1),
    ];
    const selected = selectFailureScreenshots(shots, new Set(['Pure']));
    expect(selected.map(shot => `${shot.metadata.flowName}#${shot.metadata.attemptIndex}`)).toEqual(
      ['Flaky#0', 'Pure#1', 'Flaky#1']
    );
  });

  it('keeps all when the pure set is empty', () => {
    const shots = [makeShot('A', 0), makeShot('A', 1)];
    expect(selectFailureScreenshots(shots, new Set())).toHaveLength(2);
  });
});
