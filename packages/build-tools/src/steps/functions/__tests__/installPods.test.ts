import spawn from '@expo/turtle-spawn';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { createInstallPodsBuildFunction } from '../installPods';

jest.mock('@expo/turtle-spawn');

function createInstallPodsStep(logger = createMockLogger()) {
  jest.mocked(logger.child).mockReturnValue(logger);
  return createInstallPodsBuildFunction().createBuildStepFromFunctionCall(
    createGlobalContextMock({ logger, projectTargetDirectory: '/app' }),
    { workingDirectory: 'ios' }
  );
}

describe(createInstallPodsBuildFunction, () => {
  it('runs "pod install" in a CocoaPods project', async () => {
    vol.fromJSON({
      '/app/ios/Podfile': '',
      '/app/ios/App.xcodeproj/project.pbxproj': '',
    });

    await createInstallPodsStep().executeAsync();

    expect(spawn).toHaveBeenCalledWith(
      'pod',
      ['install'],
      expect.objectContaining({ cwd: '/app/ios' })
    );
  });

  it('skips "pod install" in a Swift Package Manager project', async () => {
    vol.fromJSON({
      '/app/ios/Podfile': '',
      '/app/ios/App.xcodeproj/project.pbxproj': '',
      '/app/ios/App.xcodeproj/.spm-injected.json': '{}',
    });
    const logger = createMockLogger();

    await createInstallPodsStep(logger).executeAsync();

    expect(spawn).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('uses Swift Package Manager'));
  });
});
