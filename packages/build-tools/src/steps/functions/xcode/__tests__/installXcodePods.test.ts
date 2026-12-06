import spawn from '@expo/turtle-spawn';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../../__tests__/utils/context';
import { createInstallXcodePodsBuildFunction } from '../installXcodePods';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));

const projectDirectory = '/project';

async function runInstallXcodePodsAsync(): Promise<void> {
  const globalCtx = createGlobalContextMock({ projectTargetDirectory: projectDirectory });
  await createInstallXcodePodsBuildFunction()
    .createBuildStepFromFunctionCall(globalCtx)
    .executeAsync();
}

afterEach(() => {
  vol.reset();
});

describe(createInstallXcodePodsBuildFunction, () => {
  it('runs pod install in the project directory when it has a Podfile', async () => {
    vol.fromJSON({ Podfile: '', 'App.xcodeproj/project.pbxproj': '' }, projectDirectory);

    await runInstallXcodePodsAsync();

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith(
      'pod',
      ['install'],
      expect.objectContaining({ cwd: projectDirectory })
    );
  });

  it('does nothing when the project directory has no Podfile', async () => {
    vol.fromJSON({ 'App.xcodeproj/project.pbxproj': '', 'ios/Podfile': '' }, projectDirectory);

    await runInstallXcodePodsAsync();

    expect(spawn).not.toHaveBeenCalled();
  });
});
