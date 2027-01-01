import { BuildJob, BuildMode } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createTestIosJob, createTestXcodeJob } from '../../../__tests__/utils/job';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { createInstallPodsBuildFunction } from '../installPods';

jest.mock('@expo/turtle-spawn');

async function runInstallPodsAsync({
  job,
  workingDirectory,
  logger = createMockLogger(),
}: {
  job: BuildJob;
  workingDirectory?: string;
  logger?: ReturnType<typeof createMockLogger>;
}): Promise<void> {
  jest.mocked(logger.child).mockReturnValue(logger);
  const globalCtx = createGlobalContextMock({
    logger,
    projectTargetDirectory: '/repository',
    relativeWorkingDirectory: 'app',
    staticContextContent: { job },
  });
  globalCtx.markAsCheckedOut();
  await createInstallPodsBuildFunction()
    .createBuildStepFromFunctionCall(globalCtx, { workingDirectory })
    .executeAsync();
}

describe(createInstallPodsBuildFunction, () => {
  const withSteps = { mode: BuildMode.CUSTOM, steps: [{ uses: 'eas/install_pods' }] };

  describe('in a job without a builder', () => {
    it('runs "pod install" in a CocoaPods project', async () => {
      vol.fromJSON({
        '/repository/app/ios/Podfile': '',
        '/repository/app/ios/App.xcodeproj/project.pbxproj': '',
      });

      await runInstallPodsAsync({ job: createTestIosJob(), workingDirectory: 'ios' });

      expect(spawn).toHaveBeenCalledWith(
        'pod',
        ['install'],
        expect.objectContaining({ cwd: '/repository/app/ios' })
      );
    });

    it('skips "pod install" in a Swift Package Manager project', async () => {
      vol.fromJSON({
        '/repository/app/ios/Podfile': '',
        '/repository/app/ios/App.xcodeproj/project.pbxproj': '',
        '/repository/app/ios/App.xcodeproj/.spm-injected.json': '{}',
      });
      const logger = createMockLogger();

      await runInstallPodsAsync({ job: createTestIosJob(), workingDirectory: 'ios', logger });

      expect(spawn).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('uses Swift Package Manager')
      );
    });

    it('runs "pod install" without a Podfile when the job has steps', async () => {
      vol.fromJSON({ '/repository/app/App.xcodeproj/project.pbxproj': '' });

      await runInstallPodsAsync({ job: { ...createTestIosJob(), ...withSteps } });

      expect(spawn).toHaveBeenCalledWith(
        'pod',
        ['install'],
        expect.objectContaining({ cwd: '/repository/app' })
      );
    });
  });

  it('runs "pod install" in the base directory of the app in a hook of a builder job without steps', async () => {
    vol.fromJSON({ '/repository/app/Podfile': '', '/repository/app/ios/Podfile': '' });

    await runInstallPodsAsync({ job: createTestXcodeJob({ projectDirectory: 'ios' }) });

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith(
      'pod',
      ['install'],
      expect.objectContaining({ cwd: '/repository/app' })
    );
  });

  describe('in a builder job with steps', () => {
    it.each([
      [
        'the project directory of the job',
        'ios',
        ['/repository/app/Podfile', '/repository/app/ios/Podfile'],
        '/repository/app/ios',
      ],
      [
        'a project directory from the repository root',
        '/ios',
        ['/repository/ios/Podfile'],
        '/repository/ios',
      ],
      [
        'a project directory with a "Podfile.rb"',
        'ios',
        ['/repository/app/ios/Podfile.rb'],
        '/repository/app/ios',
      ],
      [
        'the base directory of the app when the project directory has no Podfile',
        'ios',
        ['/repository/app/Podfile'],
        '/repository/app',
      ],
      [
        'the base directory of the app when only a parent directory has a Podfile',
        undefined,
        ['/repository/Podfile'],
        '/repository/app',
      ],
    ])(
      'runs "pod install" in %s',
      async (_description, projectDirectory, podfiles, podsDirectory) => {
        vol.fromJSON(Object.fromEntries(podfiles.map(podfile => [podfile, ''])));

        await runInstallPodsAsync({
          job: createTestXcodeJob({ projectDirectory, ...withSteps }),
        });

        expect(spawn).toHaveBeenCalledTimes(1);
        expect(spawn).toHaveBeenCalledWith(
          'pod',
          ['install'],
          expect.objectContaining({ cwd: podsDirectory })
        );
      }
    );

    it.each([
      ['.', '/repository/app'],
      ['other', '/repository/app/other'],
    ])(
      'runs "pod install" in the working directory "%s" of the step, even without a Podfile',
      async (workingDirectory, podsDirectory) => {
        vol.fromJSON({ '/repository/app/ios/Podfile': '' });

        await runInstallPodsAsync({
          job: createTestXcodeJob({ projectDirectory: 'ios', ...withSteps }),
          workingDirectory,
        });

        expect(spawn).toHaveBeenCalledTimes(1);
        expect(spawn).toHaveBeenCalledWith(
          'pod',
          ['install'],
          expect.objectContaining({ cwd: podsDirectory })
        );
      }
    );

    it.each([
      [
        'the project directory of the job',
        'ios',
        undefined,
        '/repository/app/ios',
        'ios/App.xcodeproj',
      ],
      [
        'the base directory of the app when the project directory has no Podfile',
        'ios',
        undefined,
        '/repository/app',
        'App.xcodeproj',
      ],
      ['the working directory of the step', 'ios', 'ios', '/repository/app/ios', 'App.xcodeproj'],
    ])(
      'skips "pod install" in a Swift Package Manager project in %s',
      async (
        _description,
        projectDirectory,
        workingDirectory,
        podsDirectory,
        xcodeProjectInMessage
      ) => {
        vol.fromJSON({
          [`${podsDirectory}/Podfile`]: '',
          [`${podsDirectory}/App.xcodeproj/.spm-injected.json`]: '',
        });
        const logger = createMockLogger();

        await runInstallPodsAsync({
          job: createTestXcodeJob({ projectDirectory, ...withSteps }),
          workingDirectory,
          logger,
        });

        expect(spawn).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith(
          `The iOS project uses Swift Package Manager (${xcodeProjectInMessage}/.spm-injected.json exists). Skipping "pod install".`
        );
      }
    );

    it.each([
      ['the project directory of the job', 'ios', '/app/ios'],
      ['the base directory of the app when the job has no project directory', undefined, '/app'],
    ])(
      'skips "pod install" when only a subdirectory has a Podfile, and names %s',
      async (_description, projectDirectory, directoryInMessage) => {
        vol.fromJSON({ [`/repository${directoryInMessage}/App/Podfile`]: '' });
        const logger = createMockLogger();

        await runInstallPodsAsync({
          job: createTestXcodeJob({ projectDirectory, ...withSteps }),
          logger,
        });

        expect(spawn).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith(
          `Found no Podfile in "${directoryInMessage}" (a path from the repository root). Skipping "pod install". If the app has a Podfile, set "working_directory" of this step to its directory.`
        );
      }
    );
  });
});
