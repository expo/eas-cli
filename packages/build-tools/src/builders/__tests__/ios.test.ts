import { BuildMode, BuildPhase, BuildPhaseResult, LogMarker } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { vol } from 'memfs';

import { mockEmptyProjectSources } from '../../__tests__/utils/builderWorkflow';
import { createTestBuildContext } from '../../__tests__/utils/context';
import {
  createTestIosJob,
  createTestXcodeJob,
  createTestXcodeSimulatorJob,
} from '../../__tests__/utils/job';
import { prepareProjectSourcesAsync } from '../../common/projectSources';
import { installPods } from '../../ios/pod';
import { downloadApplicationArchiveAsync } from '../../ios/resign';
import { runHookIfPresent } from '../../utils/hooks';
import { runBuilderWithHooksAsync } from '../common';
import { runCustomBuildAsync } from '../custom';
import iosBuilder from '../ios';

jest.mock('../common', () => ({ runBuilderWithHooksAsync: jest.fn(async () => ({})) }));
jest.mock('../custom', () => ({ runCustomBuildAsync: jest.fn(async () => ({})) }));
jest.mock('../../common/projectSources');
jest.mock('../../common/setup');
jest.mock('../../ios/credentials/manager');
jest.mock('../../ios/pod');
jest.mock('../../ios/resign');
jest.mock('../../ios/xcodeBuildLogs');
jest.mock('../../utils/prepareBuildExecutable', () => ({ prepareExecutableAsync: jest.fn() }));
jest.mock('../../utils/hooks', () => ({
  ...jest.requireActual('../../utils/hooks'),
  runHookIfPresent: jest.fn(),
}));

afterEach(() => {
  vol.reset();
});

describe(iosBuilder, () => {
  it.each([
    ['an unknown builder', { builder: 'unknown' }, '"builder" must be [xcode]'],
    [
      'a builder and the custom mode without steps',
      { mode: BuildMode.CUSTOM },
      '"steps" is required',
    ],
    [
      'a builder and the resign mode',
      { mode: BuildMode.RESIGN },
      '"mode" must be one of [build, custom]',
    ],
    [
      'a builder and the repack mode',
      { mode: BuildMode.REPACK },
      '"mode" must be one of [build, custom]',
    ],
  ])(
    'fails a job with %s in the validation of the Xcode runner',
    async (_description, overrides, expectedMessage) => {
      await expect(
        iosBuilder(createTestBuildContext(createTestXcodeJob(overrides)))
      ).rejects.toMatchObject({
        trackingCode: 'INVALID_BUILDER_JOB',
        message: expect.stringContaining(expectedMessage),
      });
      expect(runCustomBuildAsync).not.toHaveBeenCalled();
      expect(runBuilderWithHooksAsync).not.toHaveBeenCalled();
      expect(prepareProjectSourcesAsync).not.toHaveBeenCalled();
    }
  );

  it('runs a valid job with the Xcode builder through the Xcode steps', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(createTestXcodeSimulatorJob());

    await expect(iosBuilder(ctx)).rejects.toMatchObject({
      errorCode: 'XCODE_PROJECT_FILE_NOT_FOUND',
    });
    expect(runBuilderWithHooksAsync).not.toHaveBeenCalled();
  });

  it('runs a job with the Xcode builder and steps through the builder runner', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createTestXcodeSimulatorJob({ mode: BuildMode.CUSTOM, steps: [{ uses: 'eas/build' }] })
    );

    await expect(iosBuilder(ctx)).rejects.toMatchObject({
      errorCode: 'XCODE_PROJECT_FILE_NOT_FOUND',
    });
    expect(runCustomBuildAsync).not.toHaveBeenCalled();
  });

  it('routes a job without a builder by its mode', async () => {
    await iosBuilder(createTestBuildContext(createTestIosJob()));
    expect(runBuilderWithHooksAsync).toHaveBeenCalledTimes(1);

    await iosBuilder(createTestBuildContext({ ...createTestIosJob(), mode: BuildMode.CUSTOM }));
    expect(runCustomBuildAsync).toHaveBeenCalledTimes(1);

    await iosBuilder(createTestBuildContext({ ...createTestIosJob(), mode: BuildMode.REPACK }));
    expect(runCustomBuildAsync).toHaveBeenCalledTimes(2);

    vol.mkdirSync('/workingdir/env', { recursive: true });
    jest.mocked(downloadApplicationArchiveAsync).mockRejectedValue(new Error('stop here'));
    await expect(
      iosBuilder(createTestBuildContext({ ...createTestIosJob(), mode: BuildMode.RESIGN }))
    ).rejects.toThrow('Download application archive build phase');
    expect(downloadApplicationArchiveAsync).toHaveBeenCalledTimes(1);
    expect(runBuilderWithHooksAsync).toHaveBeenCalledTimes(1);
    expect(runCustomBuildAsync).toHaveBeenCalledTimes(2);
  });
});

describe('iosBuilder install pods phase', () => {
  function getPhaseLogger(defaultLogger: bunyan, phase: BuildPhase): bunyan {
    const childMock = jest.mocked(defaultLogger.child);
    const index = childMock.mock.calls.findIndex(
      ([fields]) => (fields as { phase?: BuildPhase }).phase === phase
    );
    return childMock.mock.results[index].value;
  }

  async function runBuildUntilPostInstallHookAsync(files: Record<string, string>): Promise<bunyan> {
    vol.fromJSON({ '/workingdir/env/.keep': '', ...files });
    jest.mocked(runBuilderWithHooksAsync).mockImplementationOnce(async (ctx, buildAsync) => {
      await buildAsync(ctx);
      return {};
    });
    jest.mocked(runHookIfPresent).mockRejectedValueOnce(new Error('stop after install pods'));
    jest.mocked(installPods).mockResolvedValue({
      spawnPromise: Promise.resolve(),
    } as unknown as Awaited<ReturnType<typeof installPods>>);
    const ctx = createTestBuildContext(createTestIosJob());
    const defaultLogger = ctx.logger;

    await expect(iosBuilder(ctx)).rejects.toThrow();
    expect(runHookIfPresent).toHaveBeenCalled();
    return getPhaseLogger(defaultLogger, BuildPhase.INSTALL_PODS);
  }

  it('runs "pod install" in a CocoaPods project', async () => {
    const phaseLogger = await runBuildUntilPostInstallHookAsync({
      '/workingdir/build/ios/Podfile': '',
      '/workingdir/build/ios/App.xcodeproj/project.pbxproj': '',
    });

    expect(installPods).toHaveBeenCalledTimes(1);
    expect(phaseLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({ marker: LogMarker.END_PHASE, result: BuildPhaseResult.SUCCESS }),
      `End phase: ${BuildPhase.INSTALL_PODS}`
    );
  });

  it('skips "pod install" in a Swift Package Manager project', async () => {
    const phaseLogger = await runBuildUntilPostInstallHookAsync({
      '/workingdir/build/ios/Podfile': '',
      '/workingdir/build/ios/App.xcodeproj/project.pbxproj': '',
      '/workingdir/build/ios/App.xcodeproj/.spm-injected.json': '{}',
    });

    expect(installPods).not.toHaveBeenCalled();
    expect(phaseLogger.info).toHaveBeenCalledWith(
      'The iOS project uses Swift Package Manager (ios/App.xcodeproj/.spm-injected.json exists). Skipping "pod install".'
    );
    expect(phaseLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({ marker: LogMarker.END_PHASE, result: BuildPhaseResult.SKIPPED }),
      `End phase: ${BuildPhase.INSTALL_PODS}`
    );
  });
});
