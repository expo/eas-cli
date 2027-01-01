import { BuildJob } from '@expo/eas-build-job';
import { BuildStep } from '@expo/steps';
import { vol } from 'memfs';
import path from 'node:path';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import {
  createTestIosJob,
  createTestXcodeJob,
  createTestXcodeSimulatorJob,
} from '../../../__tests__/utils/job';
import { createTestDetectedXcodeProject } from '../../../__tests__/utils/xcodeProject';
import { getSharedStepResults } from '../../utils/appBuild/results';
import { DistributionType } from '../../utils/ios/credentials/provisioningProfile';
import { runFastlaneGym } from '../../utils/ios/fastlane';
import { readSchemeBuildSettingsAsync } from '../../utils/ios/xcodeProject/buildSettings';
import { detectXcodeProjectAsync } from '../xcode/detectXcodeProject';
import { createXcodeBuildBuildFunction } from '../xcodeBuild';

jest.mock('../../utils/ios/fastlane');
jest.mock('../../utils/ios/xcodeProject/buildSettings');
jest.mock('../xcode/detectXcodeProject');

const REPOSITORY_DIRECTORY = '/repository';
const EXPO_BUILD_DIRECTORY = `${REPOSITORY_DIRECTORY}/ios/build`;
const PROJECT = createTestDetectedXcodeProject();
const SIGNING = {
  xcodeprojPath: PROJECT.xcodeprojPath,
  buildConfiguration: 'Release',
  targets: PROJECT.targets,
  exportOptions: {
    keychainPath: '/keychains/build.keychain',
    distributionType: DistributionType.APP_STORE,
    provisioningProfileUuidByBundleIdentifier: { 'com.example.app': 'app-uuid' },
  },
};

function createStep(
  job: BuildJob,
  {
    signings = [],
    callInputs,
    workingDirectory,
  }: { signings?: object[]; callInputs?: Record<string, unknown>; workingDirectory?: string } = {}
): BuildStep {
  const global = createGlobalContextMock({
    projectTargetDirectory: REPOSITORY_DIRECTORY,
    staticContextContent: { job },
  });
  getSharedStepResults(global).xcodeSignings.push(
    ...signings.map(signing => ({ ...SIGNING, ...signing }))
  );
  return createXcodeBuildBuildFunction().createBuildStepFromFunctionCall(global, {
    callInputs,
    workingDirectory,
  });
}

function mockSimulatorProject(): void {
  jest.mocked(detectXcodeProjectAsync).mockResolvedValue(
    createTestDetectedXcodeProject({
      sdk: 'iphonesimulator',
      destination: 'generic/platform=iOS Simulator',
    })
  );
  jest.mocked(readSchemeBuildSettingsAsync).mockImplementation(async ({ derivedDataPath }) => [
    {
      target: 'MyApp',
      buildSettings: {
        TARGET_BUILD_DIR: `${derivedDataPath}/Build/Products`,
        FULL_PRODUCT_NAME: 'MyApp.app',
      },
    },
  ]);
}

function readGymfile(): string {
  const [{ gymfileDirectory }] = jest.mocked(runFastlaneGym).mock.calls[0];
  return vol.readFileSync(path.join(gymfileDirectory, 'Gymfile'), 'utf8') as string;
}

function mockGymExporting(files: Record<string, string>): void {
  jest.mocked(runFastlaneGym).mockImplementation(async ({ gymfileDirectory }) => {
    const gymfile = vol.readFileSync(path.join(gymfileDirectory, 'Gymfile'), 'utf8') as string;
    const [, outputDirectory] = gymfile.match(/output_directory\("(.*)"\)/)!;
    vol.fromJSON(files, outputDirectory);
  });
}

beforeEach(() => {
  vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/ios/Podfile`]: '' });
  jest.mocked(detectXcodeProjectAsync).mockResolvedValue(PROJECT);
  mockGymExporting({ 'MyApp.ipa': '' });
});

describe(createXcodeBuildBuildFunction, () => {
  it('archives and exports with the last signing of the same project, configuration and targets', async () => {
    const step = createStep(createTestIosJob(), {
      signings: [
        { exportOptions: { ...SIGNING.exportOptions, keychainPath: '/keychains/old.keychain' } },
        {},
        { buildConfiguration: 'Staging' },
      ],
    });

    await step.executeAsync();

    expect(readGymfile()).toContain('--keychain /keychains/build.keychain');
    expect(readGymfile()).toContain('"com.example.app" => "app-uuid"');
    const archivePath = step.outputById.application_archive_path.value;
    expect(archivePath).toMatch(/\/MyApp\.ipa$/);
    expect(getSharedStepResults(step.ctx.global).compiledApps).toEqual([
      { files: [archivePath], sdk: 'iphoneos' },
    ]);
  });

  it('builds an Expo project in the working directory of the step', async () => {
    vol.fromJSON({ 'apps/mobile/ios/Podfile': '' }, REPOSITORY_DIRECTORY);
    const step = createStep(createTestIosJob(), {
      signings: [{}],
      workingDirectory: 'apps/mobile',
    });

    await step.executeAsync();

    expect(runFastlaneGym).toHaveBeenCalledWith(
      expect.objectContaining({ workingDir: `${REPOSITORY_DIRECTORY}/apps/mobile` })
    );
    expect(vol.existsSync(`${REPOSITORY_DIRECTORY}/apps/mobile/ios/build/MyApp.ipa`)).toBe(true);
  });

  it('gives the runtime version in "with" to the build', async () => {
    const step = createStep(createTestIosJob(), {
      signings: [{}],
      callInputs: { resolved_eas_update_runtime_version: '1.0.0' },
    });

    await step.executeAsync();

    expect(runFastlaneGym).toHaveBeenCalledWith(
      expect.objectContaining({ extraEnv: { EXPO_UPDATES_FINGERPRINT_OVERRIDE: '1.0.0' } })
    );
  });

  it.each([
    ['no step signed the project', []],
    ['only another configuration is signed', [{ buildConfiguration: 'Staging' }]],
    ['only another project is signed', [{ xcodeprojPath: '/repository/Other.xcodeproj' }]],
    ['a target is not signed', [{ targets: PROJECT.targets.slice(0, 1) }]],
  ])('fails a build for a device when %s', async (_description, signings) => {
    const step = createStep(createTestXcodeJob(), { signings });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_SIGNING_NOT_CONFIGURED',
      message:
        'EAS cannot export an app for a device, because no earlier "eas/xcode_configure_signing" step signed the scheme "MyApp" with the configuration "Release". Run it before this step with the same project, scheme and configuration. If the job has no signing credentials, build and export the app with your own command.',
    });
    expect(runFastlaneGym).not.toHaveBeenCalled();
  });

  it('builds a simulator app without a signing', async () => {
    mockSimulatorProject();
    jest.mocked(runFastlaneGym).mockImplementation(async ({ gymfileDirectory }) => {
      vol.fromJSON({ 'derived-data/Build/Products/MyApp.app/Info.plist': '' }, gymfileDirectory);
    });
    const step = createStep(createTestXcodeSimulatorJob());

    await step.executeAsync();

    expect(readGymfile()).toContain('generic/platform=iOS Simulator');
    expect(step.outputById.application_archive_path.value).toMatch(/\/Products\/MyApp\.app$/);
  });

  it('builds an Expo project in "ios/build"', async () => {
    const exportedFiles = { 'MyApp.ipa': 'app', 'MyApp.app.dSYM.zip': 'symbols' };
    mockGymExporting(exportedFiles);
    const step = createStep(createTestIosJob(), { signings: [{}] });

    await step.executeAsync();

    const [{ gymArgs }] = jest.mocked(runFastlaneGym).mock.calls[0];
    expect(gymArgs?.slice(-4)).toEqual([
      '--derived_data_path',
      EXPO_BUILD_DIRECTORY,
      '--output_directory',
      EXPO_BUILD_DIRECTORY,
    ]);
    expect(vol.toJSON(EXPO_BUILD_DIRECTORY, {}, /* isRelative */ true)).toEqual(exportedFiles);
    expect(step.ctx.logger.info).not.toHaveBeenCalledWith(expect.stringMatching(/^Removing/));
  });

  it('does not change the "build" directory of a native project', async () => {
    vol.fromJSON({ 'Earlier.ipa': '' }, EXPO_BUILD_DIRECTORY);
    const step = createStep(createTestXcodeJob({ projectDirectory: 'ios' }), { signings: [{}] });

    await step.executeAsync();

    expect(vol.readdirSync(EXPO_BUILD_DIRECTORY)).toEqual(['Earlier.ipa']);
  });

  it('returns an app that a later build of the Expo project does not replace', async () => {
    const first = createStep(createTestIosJob(), { signings: [{}] });
    const second = createStep(createTestIosJob(), { signings: [{}] });

    mockGymExporting({ 'MyApp.ipa': 'first app' });
    await first.executeAsync();
    mockGymExporting({ 'MyApp.ipa': 'second app' });
    await second.executeAsync();

    const readApp = (step: BuildStep): unknown =>
      vol.readFileSync(step.outputById.application_archive_path.value as string, 'utf8');
    expect(readApp(first)).toBe('first app');
    expect(readApp(second)).toBe('second app');
  });

  it('builds an Expo project in "ios/build" and returns a copy of the simulator app', async () => {
    mockSimulatorProject();
    jest.mocked(runFastlaneGym).mockImplementation(async () => {
      vol.fromJSON({ 'Build/Products/MyApp.app/Info.plist': 'app' }, EXPO_BUILD_DIRECTORY);
    });
    const step = createStep({ ...createTestIosJob(), simulator: true });

    await step.executeAsync();

    expect(vol.existsSync(`${EXPO_BUILD_DIRECTORY}/Build/Products/MyApp.app`)).toBe(true);
    const appPath = step.outputById.application_archive_path.value as string;
    expect(appPath).not.toContain(REPOSITORY_DIRECTORY);
    expect(vol.readFileSync(`${appPath}/Info.plist`, 'utf8')).toBe('app');
    expect(step.ctx.logger.info).toHaveBeenCalledWith(`Built "${appPath}".`);
  });

  it('removes the app of an earlier build from "ios/build" and keeps the other files', async () => {
    vol.fromJSON(
      {
        'Build/Products/Earlier.app/Info.plist': '',
        'Earlier.ipa': '',
        'Earlier.app.dSYM.zip': '',
        'generated/ios/codegen.h': '',
      },
      EXPO_BUILD_DIRECTORY
    );
    const step = createStep(createTestIosJob(), { signings: [{}] });

    await step.executeAsync();

    expect(vol.readdirSync(EXPO_BUILD_DIRECTORY)).toEqual(['MyApp.ipa', 'generated']);
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/^Removing .*Earlier\.ipa/)
    );
  });

  it('builds the project, the scheme and the configuration in "with"', async () => {
    jest
      .mocked(detectXcodeProjectAsync)
      .mockResolvedValue(createTestDetectedXcodeProject({ buildConfiguration: 'Staging' }));
    const step = createStep(createTestXcodeJob({ scheme: 'MyApp', projectDirectory: 'ios' }), {
      signings: [{ buildConfiguration: 'Staging' }],
      callInputs: {
        project_directory: 'native',
        xcode_project_file: 'Demo.xcodeproj',
        xcode_scheme: 'Demo',
        xcode_configuration: 'Staging',
      },
    });

    await step.executeAsync();

    expect(detectXcodeProjectAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        location: expect.objectContaining({ projectDirectory: `${REPOSITORY_DIRECTORY}/native` }),
        projectFile: 'Demo.xcodeproj',
        scheme: 'Demo',
        buildConfiguration: 'Staging',
      }),
      expect.anything()
    );
  });

  it('removes the log of an earlier build, so that the logs show this one', async () => {
    const step = createStep(createTestXcodeJob(), { signings: [{}] });
    const { buildLogsDirectory } = step.ctx.global;
    vol.fromJSON({ 'Earlier.log': '', 'keep.txt': '' }, buildLogsDirectory);

    await step.executeAsync();

    expect(vol.readdirSync(buildLogsDirectory)).toEqual(['keep.txt']);
  });

  it('names this step when the Xcode build fails', async () => {
    jest.mocked(runFastlaneGym).mockRejectedValue(new Error('fastlane exited with 1'));
    const step = createStep(createTestXcodeJob(), { signings: [{}] });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_BUILD_FAILED',
      message: expect.stringContaining('The errors are in the "eas/xcode_build" step.'),
    });
  });
});
