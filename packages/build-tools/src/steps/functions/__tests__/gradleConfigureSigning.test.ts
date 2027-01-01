import { Android, BuildJob, Metadata } from '@expo/eas-build-job';
import spawn from '@expo/spawn-async';
import { BuildStep } from '@expo/steps';
import { Client } from '@urql/core';
import { vol } from 'memfs';
import { createHash } from 'node:crypto';
import os from 'node:os';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import {
  createTestAndroidJob,
  createTestGradleJob,
  createTestIosJob,
} from '../../../__tests__/utils/job';
import { CustomBuildContext } from '../../../customBuildContext';
import { resolveStoredAndroidKeystoreAsync } from '../../utils/android/credentials/storedKeystore';
import { getSharedStepResults } from '../../utils/appBuild/results';
import { createGradleConfigureSigningBuildFunction } from '../gradleConfigureSigning';

jest.mock('@expo/spawn-async');
jest.mock('../../utils/android/credentials/storedKeystore');

const KEYSTORE: Android.Keystore = {
  dataBase64: Buffer.from('keystore').toString('base64'),
  keystorePassword: 'store-password',
  keyAlias: 'upload',
};
const GRADLE_PROPERTIES_PATH = `${os.homedir()}/.gradle/gradle.properties`;
const graphqlClient = {} as Client;
const addBuildLogMask = jest.fn();

function createStep(
  job: BuildJob,
  { metadata, env }: { metadata?: Partial<Metadata>; env?: Record<string, string> } = {}
): BuildStep {
  return createGradleConfigureSigningBuildFunction({
    job,
    metadata,
    graphqlClient,
    runtimeApi: { addBuildLogMask },
  } as unknown as CustomBuildContext<BuildJob>).createBuildStepFromFunctionCall(
    createGlobalContextMock({
      projectTargetDirectory: '/repository',
      staticContextContent: { job },
    }),
    { env }
  );
}

function createExpoJob(keystore?: Android.Keystore): Android.Job {
  return {
    ...createTestAndroidJob(),
    secrets: keystore ? { buildCredentials: { keystore } } : {},
  };
}

beforeEach(() => {
  jest.mocked(resolveStoredAndroidKeystoreAsync).mockResolvedValue(KEYSTORE);
  jest.mocked(spawn).mockImplementation((async (_command: string, args: string[]) => {
    vol.writeFileSync(args[args.indexOf('-file') + 1], 'certificate');
    return {};
  }) as any);
});

describe(createGradleConfigureSigningBuildFunction, () => {
  it('signs a job with a builder with the keystore that is stored on EAS', async () => {
    const job = createTestGradleJob({
      appIdentifier: 'com.example.app',
      keystoreName: 'Upload',
    });
    const step = createStep(job);

    await step.executeAsync();

    expect(resolveStoredAndroidKeystoreAsync).toHaveBeenCalledWith(graphqlClient, {
      appId: job.appId,
      applicationIdentifier: 'com.example.app',
      keystoreName: 'Upload',
    });
    const properties = vol.readFileSync(GRADLE_PROPERTIES_PATH, 'utf8');
    expect(properties).toContain('android.injected.signing.key.alias=upload');
    expect(properties).toContain('android.injected.signing.store.password=store-password');
    expect(addBuildLogMask).toHaveBeenCalledWith('store-password');
    expect(getSharedStepResults(step.ctx.global).gradleCertificateSha256).toBe(
      createHash('sha256').update('certificate').digest('hex')
    );
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      expect.stringContaining(
        'Gradle signs the build with the key "upload" of the stored keystore.'
      )
    );
  });

  it('signs a job with a build profile with the keystore of the job', async () => {
    const step = createStep(createExpoJob(KEYSTORE), {
      metadata: { credentialsSource: 'local' },
    });

    await step.executeAsync();

    expect(resolveStoredAndroidKeystoreAsync).not.toHaveBeenCalled();
    expect(vol.readFileSync(GRADLE_PROPERTIES_PATH, 'utf8')).toContain(
      'android.injected.signing.key.alias=upload'
    );
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      expect.stringContaining(
        'Gradle signs the build with the key "upload" of the keystore of "credentials.json".'
      )
    );
  });

  it('names "credentials.json" when keytool cannot read a local keystore', async () => {
    jest
      .mocked(spawn)
      .mockRejectedValue(Object.assign(new Error(), { status: 1, stdout: 'keytool error' }));
    const step = createStep(createExpoJob(KEYSTORE), {
      metadata: { credentialsSource: 'local' },
    });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'ANDROID_CREDENTIALS_NOT_USABLE',
      message:
        'EAS cannot read the key "upload" from the keystore of "credentials.json". The keytool output above has the reason. Check the keystore, its password and the key alias in "credentials.json".',
    });
  });

  it('reads a relative GRADLE_USER_HOME from the "android" directory, also before "eas/prebuild" creates it', async () => {
    const step = createStep(createExpoJob(KEYSTORE), { env: { GRADLE_USER_HOME: '.gradle-home' } });

    await step.executeAsync();

    expect(vol.existsSync('/repository/android/.gradle-home/gradle.properties')).toBe(true);
  });

  it.each([
    [
      '"credentials: none"',
      createTestGradleJob({ credentials: 'none', appIdentifier: undefined }),
      'This job has no signing credentials ("credentials: none"), so this step signs nothing and the project signs the app. To change that, set "credentials: remote" to sign with the keystore stored on EAS.',
    ],
    [
      '"withoutCredentials"',
      createExpoJob(),
      'This job has no signing credentials ("withoutCredentials": true in the build profile), so this step signs nothing and the project signs the app. To change that, remove "withoutCredentials" from the build profile to sign with the credentials of the app.',
    ],
  ])('signs nothing in a job with %s', async (_setting, job, message) => {
    const step = createStep(job);

    await step.executeAsync();

    expect(step.ctx.logger.info).toHaveBeenCalledWith(message);
    expect(vol.existsSync(GRADLE_PROPERTIES_PATH)).toBe(false);
  });

  it('fails in an iOS job', async () => {
    await expect(createStep(createTestIosJob()).executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_STEP_WRONG_PLATFORM',
    });
  });
});
