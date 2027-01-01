import { BuildJob, Ios, Workflow } from '@expo/eas-build-job';
import plist from '@expo/plist';
import { BuildStep } from '@expo/steps';
import { Client } from '@urql/core';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import {
  createTestGradleJob,
  createTestIosJob,
  createTestXcodeJob,
  createTestXcodeSimulatorJob,
} from '../../../__tests__/utils/job';
import { createTestDetectedXcodeProject } from '../../../__tests__/utils/xcodeProject';
import { CustomBuildContext } from '../../../customBuildContext';
import { getSharedStepResults } from '../../utils/appBuild/results';
import { DistributionType } from '../../utils/ios/credentials/provisioningProfile';
import { resolveStoredIosBuildCredentialsAsync } from '../../utils/ios/credentials/storedCredentials';
import { installIosCredentialsAsync } from '../prepareIosCredentials';
import { configureXcodeSigningAsync } from '../xcode/configureXcodeSigning';
import { detectXcodeProjectAsync } from '../xcode/detectXcodeProject';
import { createXcodeConfigureSigningBuildFunction } from '../xcodeConfigureSigning';

jest.mock('../../utils/ios/credentials/storedCredentials');
jest.mock('../prepareIosCredentials');
jest.mock('../xcode/configureXcodeSigning');
jest.mock('../xcode/detectXcodeProject');

const REPOSITORY_DIRECTORY = '/repository';
const ENTITLEMENTS_PATH = `${REPOSITORY_DIRECTORY}/MyApp/MyApp.entitlements`;
const PROJECT = createTestDetectedXcodeProject();
const INSTALLED_CREDENTIALS = {
  keychainPath: '/keychains/build.keychain',
  distributionType: DistributionType.AD_HOC,
  profileByTargetName: Object.fromEntries(
    PROJECT.targets.map(({ name, bundleIdentifier }) => [
      name,
      {
        bundleIdentifier,
        profileName: `${name} Profile`,
        profileUuid: `${name}-uuid`,
        teamId: 'ABCDE12345',
        certificateCommonName: 'iPhone Distribution: Example (ABCDE12345)',
      },
    ])
  ),
};
const TARGET_CREDENTIALS: Ios.TargetCredentials = {
  provisioningProfileBase64: 'cHJvZmlsZQ==',
  distributionCertificate: { dataBase64: 'Y2VydGlmaWNhdGU=', password: '' },
};
const graphqlClient = {} as Client;

function createStep(job: BuildJob, callInputs?: Record<string, unknown>): BuildStep {
  return createXcodeConfigureSigningBuildFunction({
    job,
    graphqlClient,
  } as CustomBuildContext<BuildJob>).createBuildStepFromFunctionCall(
    createGlobalContextMock({
      projectTargetDirectory: REPOSITORY_DIRECTORY,
      staticContextContent: { job },
    }),
    { callInputs }
  );
}

function createExpoJob(buildCredentials?: Ios.BuildCredentials): Ios.Job {
  return { ...createTestIosJob(), secrets: { buildCredentials } };
}

beforeEach(() => {
  vol.fromJSON({
    [`${REPOSITORY_DIRECTORY}/ios/Podfile`]: '',
    [ENTITLEMENTS_PATH]:
      '<plist version="1.0"><dict><key>com.apple.developer.icloud-container-environment</key><string>Production</string></dict></plist>',
  });
  jest.mocked(detectXcodeProjectAsync).mockResolvedValue(PROJECT);
  jest.mocked(installIosCredentialsAsync).mockResolvedValue(INSTALLED_CREDENTIALS);
  jest
    .mocked(configureXcodeSigningAsync)
    .mockResolvedValue({ entitlementsPath: ENTITLEMENTS_PATH });
});

describe(createXcodeConfigureSigningBuildFunction, () => {
  it('signs a job with a builder with the credentials that are stored on EAS', async () => {
    const buildCredentials = { MyApp: TARGET_CREDENTIALS, Widget: TARGET_CREDENTIALS };
    jest.mocked(resolveStoredIosBuildCredentialsAsync).mockResolvedValue(buildCredentials);
    const job = createTestXcodeJob({
      distribution: 'internal',
      enterpriseProvisioning: 'universal',
    });
    const step = createStep(job, { xcode_scheme: 'MyApp Staging' });

    await step.executeAsync();

    expect(detectXcodeProjectAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        location: expect.objectContaining({ projectDirectory: REPOSITORY_DIRECTORY }),
        scheme: 'MyApp Staging',
        simulator: false,
      }),
      expect.anything()
    );
    expect(resolveStoredIosBuildCredentialsAsync).toHaveBeenCalledWith(graphqlClient, {
      appId: job.appId,
      targets: PROJECT.targets,
      distribution: 'internal',
      enterpriseProvisioning: 'universal',
    });
    expect(installIosCredentialsAsync).toHaveBeenCalledWith(
      buildCredentials,
      expect.objectContaining({ targets: PROJECT.targets })
    );
    expect(configureXcodeSigningAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        xcodeprojPath: PROJECT.xcodeprojPath,
        buildConfiguration: 'Release',
        sdk: 'iphoneos',
        targets: PROJECT.targets,
        installedCredentials: INSTALLED_CREDENTIALS,
      })
    );
  });

  it('remembers the export options and writes them to a file for a command of the user', async () => {
    const step = createStep(createTestXcodeJob());

    await step.executeAsync();

    expect(getSharedStepResults(step.ctx.global).xcodeSignings).toEqual([
      {
        xcodeprojPath: PROJECT.xcodeprojPath,
        buildConfiguration: 'Release',
        targets: PROJECT.targets,
        exportOptions: {
          keychainPath: '/keychains/build.keychain',
          distributionType: 'ad-hoc',
          provisioningProfileUuidByBundleIdentifier: {
            'com.example.app': 'MyApp-uuid',
            'com.example.app.widget': 'Widget-uuid',
          },
          iCloudContainerEnvironment: 'Production',
        },
      },
    ]);
    const plistPath = step.outputById.export_options_plist_path.value as string;
    expect(plist.parse(vol.readFileSync(plistPath, 'utf8') as string)).toEqual({
      method: 'ad-hoc',
      signingStyle: 'manual',
      teamID: 'ABCDE12345',
      provisioningProfiles: {
        'com.example.app': 'MyApp-uuid',
        'com.example.app.widget': 'Widget-uuid',
      },
      iCloudContainerEnvironment: 'Production',
    });
  });

  it('leaves the iCloud environment out of the file when the app has none', async () => {
    jest.mocked(configureXcodeSigningAsync).mockResolvedValue({});
    const step = createStep(createTestXcodeJob());

    await step.executeAsync();

    const plistPath = step.outputById.export_options_plist_path.value as string;
    expect(vol.readFileSync(plistPath, 'utf8')).not.toContain('iCloudContainerEnvironment');
  });

  it('signs a job with a build profile with the credentials of its targets in the job', async () => {
    const step = createStep(
      createExpoJob({
        MyApp: TARGET_CREDENTIALS,
        Widget: TARGET_CREDENTIALS,
        Clip: TARGET_CREDENTIALS,
      })
    );

    await step.executeAsync();

    expect(resolveStoredIosBuildCredentialsAsync).not.toHaveBeenCalled();
    expect(installIosCredentialsAsync).toHaveBeenCalledWith(
      { MyApp: TARGET_CREDENTIALS, Widget: TARGET_CREDENTIALS },
      expect.anything()
    );
  });

  it.each([
    [
      Workflow.GENERIC,
      'EAS CLI collects credentials for the application target of the scheme in the build profile, and for its target dependencies. Set "scheme" in eas.json to the scheme that this step uses, or add this target to "Target Dependencies" of the application target in Xcode.',
    ],
    [
      Workflow.MANAGED,
      'EAS CLI reads the extensions of the app from the app config. Add this target to "extra.eas.build.experimental.ios.appExtensions" in the app config.',
    ],
  ])(
    'fails when the credentials of a %s job have no entry for a target',
    async (type, howToFix) => {
      const step = createStep({ ...createExpoJob({ MyApp: TARGET_CREDENTIALS }), type });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'IOS_TARGET_WITHOUT_CREDENTIALS',
        message: `The credentials of this build have no entry for the target "Widget" ("com.example.app.widget"). They have entries for these targets: MyApp. ${howToFix} Then start a new build.`,
      });
      expect(installIosCredentialsAsync).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      'for a simulator',
      createTestXcodeSimulatorJob(),
      'This job builds an app for the simulator, so there is nothing to sign.',
    ],
    [
      'without credentials',
      createExpoJob(),
      'This job has no signing credentials ("withoutCredentials": true in the build profile), so this step signs nothing. To sign the app, remove "withoutCredentials" from the build profile.',
    ],
  ])('signs nothing in a job %s', async (_description, job, message) => {
    const step = createStep(job);

    await step.executeAsync();

    expect(step.ctx.logger.info).toHaveBeenCalledWith(message);
    expect(detectXcodeProjectAsync).not.toHaveBeenCalled();
    expect(step.outputById.export_options_plist_path.value).toBeUndefined();
    expect(getSharedStepResults(step.ctx.global).xcodeSignings).toEqual([]);
  });

  it('fails in an Android job', async () => {
    await expect(createStep(createTestGradleJob()).executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_STEP_WRONG_PLATFORM',
    });
  });
});
