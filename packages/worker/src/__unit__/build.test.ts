import { BuildContext, Builders } from '@expo/build-tools';
import {
  BuildMode,
  Builder,
  EnvironmentSecretType,
  Platform,
  Workflow,
  errors,
} from '@expo/eas-build-job';

import { build } from '../build';
import { logProjectDependenciesAsync } from '../external/analytics';
import { createBuildLoggerWithSecretsFilter } from '../logger';

jest.mock('../runtimeEnvironment');
jest.mock('../displayRuntimeInfo');
jest.mock('../external/analytics', () => ({
  Event: { WORKER_BUILD_FAIL: 'fail' },
  logProjectDependenciesAsync: jest.fn(),
}));
jest.mock('@expo/build-tools', () => ({
  ...jest.requireActual('@expo/build-tools'),
  Builders: { androidBuilder: jest.fn(async () => ({})), iosBuilder: jest.fn(async () => ({})) },
}));

const analytics: any = { logEvent: jest.fn(), flushEventsAsync: jest.fn(async () => {}) };

function createContext(jobOverrides: Record<string, unknown>): any {
  const logger: any = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), child: jest.fn() };
  logger.child.mockReturnValue(logger);
  const ctx = new BuildContext(
    { type: Workflow.GENERIC, ...jobOverrides } as any,
    {
      env: { __API_SERVER_URL: 'http://api.expo.test' },
      workingdir: '/tmp/build',
      logger,
      logBuffer: {},
      metadata: {},
    } as any
  );
  jest.spyOn(ctx, 'runBuildPhase').mockImplementation(async (_phase, body) => await body());
  return ctx;
}

describe(build, () => {
  it('reports the project dependencies of a build job', async () => {
    const ctx = createContext({ platform: Platform.IOS });

    await build({ ctx, buildId: 'id', analytics });

    expect(Builders.iosBuilder).toHaveBeenCalledWith(ctx);
    expect(logProjectDependenciesAsync).toHaveBeenCalledTimes(1);
  });

  it('does not read the project dependencies of a build job that carries a builder', async () => {
    const ctx = createContext({ platform: Platform.IOS, builder: Builder.XCODE });

    await build({ ctx, buildId: 'id', analytics });

    expect(Builders.iosBuilder).toHaveBeenCalledWith(ctx);
    expect(logProjectDependenciesAsync).not.toHaveBeenCalled();
  });

  it.each([
    new Error('failed with hunter2-secret'),
    new errors.UserError('CODE', 'failed with hunter2-secret'),
  ])('masks secrets in the failure reason that analytics gets: %p', async error => {
    const { cleanUp } = await createBuildLoggerWithSecretsFilter({
      environmentSecrets: [
        { name: 'TOKEN', value: 'hunter2-secret', type: EnvironmentSecretType.STRING },
      ],
    });
    jest.mocked(Builders.iosBuilder).mockRejectedValueOnce(error);

    await expect(
      build({
        ctx: createContext({ platform: Platform.IOS, mode: BuildMode.BUILD }),
        buildId: 'id',
        analytics,
      })
    ).rejects.toBe(error);
    await cleanUp();

    expect(analytics.logEvent).toHaveBeenLastCalledWith(
      'fail',
      expect.objectContaining({ reason: 'failed with **************' })
    );
  });

  it.each([
    [
      'reports',
      'a build job with a builder',
      { mode: BuildMode.BUILD, builder: Builder.XCODE },
      [errors.ErrorCode.UNKNOWN_ERROR],
    ],
    [
      'reports',
      'a build job with a builder and steps',
      { mode: BuildMode.CUSTOM, builder: Builder.XCODE },
      [errors.ErrorCode.UNKNOWN_CUSTOM_BUILD_ERROR],
    ],
    ['does not report', 'an Expo build with steps', { mode: BuildMode.CUSTOM }, []],
  ])('%s the failure of %s to analytics', async (_verb, _description, jobOverrides, errorCodes) => {
    jest.mocked(Builders.iosBuilder).mockRejectedValueOnce(new Error('A step failed.'));

    await expect(
      build({
        ctx: createContext({ platform: Platform.IOS, ...jobOverrides }),
        buildId: 'id',
        analytics,
      })
    ).rejects.toThrow('A step failed.');

    expect(
      analytics.logEvent.mock.calls
        .filter(([event]: [string]) => event === 'fail')
        .map(([, properties]: [string, Record<string, unknown>]) => properties.error_code)
    ).toEqual(errorCodes);
  });
});
