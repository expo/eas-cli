import { Android, SystemError, UserError } from '@expo/eas-build-job';
import spawn from '@expo/spawn-async';
import { Client } from '@urql/core';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createGlobalContextMock } from '../../../../__tests__/utils/context';
import { CustomBuildContext } from '../../../../customBuildContext';
import { resolveStoredAndroidKeystoreAsync } from '../../../utils/android/credentials/storedKeystore';
import { createConfigureGradleSigningBuildFunction } from '../configureGradleSigning';

jest.mock('@expo/spawn-async');
jest.mock('../../../utils/android/credentials/storedKeystore');

const APP_ID = 'app-id';
const graphqlClient = {} as Client;
const CERTIFICATE_DER = Buffer.from('certificate');
const CERTIFICATE_SHA256 = crypto.createHash('sha256').update(CERTIFICATE_DER).digest('hex');

const KEYSTORE: Android.Keystore = {
  dataBase64: Buffer.from('keystore').toString('base64'),
  keystorePassword: 'store-password',
  keyAlias: 'upload',
  keyPassword: 'key-password',
};

let gradleUserHome: string;
const addBuildLogMask = jest.fn();

function createStep(
  callInputs: Record<string, unknown> = { application_identifier: 'dev.expo.nativeapp' },
  gradleUserHomeEnv: string = gradleUserHome
): ReturnType<
  ReturnType<typeof createConfigureGradleSigningBuildFunction>['createBuildStepFromFunctionCall']
> {
  return createConfigureGradleSigningBuildFunction({
    graphqlClient,
    runtimeApi: { addBuildLogMask },
  } as unknown as CustomBuildContext<Android.Job>).createBuildStepFromFunctionCall(
    createGlobalContextMock({ staticContextContent: { job: { appId: APP_ID } } }),
    { callInputs, env: { GRADLE_USER_HOME: gradleUserHomeEnv } }
  );
}

async function readSigningPropertiesAsync(): Promise<Record<string, string>> {
  const properties = await fs.promises.readFile(
    path.join(gradleUserHome, 'gradle.properties'),
    'utf8'
  );
  return Object.fromEntries(
    properties
      .split('\n')
      .filter(line => line.startsWith('android.injected.signing.'))
      .map(line => {
        const separatorIndex = line.indexOf('=');
        return [line.slice(0, separatorIndex), line.slice(separatorIndex + 1)];
      })
  );
}

beforeEach(async () => {
  gradleUserHome = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'gradle-user-home-'));
  jest.mocked(resolveStoredAndroidKeystoreAsync).mockResolvedValue(KEYSTORE);
  jest.mocked(spawn).mockImplementation((async (_command: string, args: string[]) => {
    await fs.promises.writeFile(args[args.indexOf('-file') + 1], CERTIFICATE_DER);
    return {};
  }) as any);
});

afterEach(async () => {
  await fs.promises.rm(gradleUserHome, { recursive: true, force: true });
});

describe(createConfigureGradleSigningBuildFunction, () => {
  it('writes the stored keystore to a file and the four signing properties to the Gradle user home', async () => {
    const step = createStep({
      application_identifier: 'dev.expo.nativeapp',
      keystore_name: 'Upload',
    });

    await step.executeAsync();

    expect(resolveStoredAndroidKeystoreAsync).toHaveBeenCalledWith(graphqlClient, {
      appId: APP_ID,
      applicationIdentifier: 'dev.expo.nativeapp',
      keystoreName: 'Upload',
    });
    const properties = await readSigningPropertiesAsync();
    expect(properties).toEqual({
      'android.injected.signing.store.file': expect.any(String),
      'android.injected.signing.store.password': 'store-password',
      'android.injected.signing.key.alias': 'upload',
      'android.injected.signing.key.password': 'key-password',
    });
    const keystorePath = properties['android.injected.signing.store.file'];
    await expect(fs.promises.readFile(keystorePath, 'utf8')).resolves.toBe('keystore');
    expect(path.relative(step.ctx.workingDirectory, keystorePath)).toMatch(/^\.\./);
  });

  it('outputs the SHA-256 of the certificate that keytool reads with the password in the environment', async () => {
    const step = createStep();

    await step.executeAsync();

    expect(step.getOutputValueByName('certificate_sha256')).toBe(CERTIFICATE_SHA256);
    const [command, args, options] = jest.mocked(spawn).mock.calls[0];
    expect(command).toBe('keytool');
    expect(args).toEqual([
      '-exportcert',
      '-alias',
      'upload',
      '-keystore',
      expect.any(String),
      '-storepass:env',
      'EAS_KEYSTORE_PASSWORD',
      '-file',
      expect.any(String),
    ]);
    expect(options?.env).toMatchObject({ EAS_KEYSTORE_PASSWORD: 'store-password' });
  });

  it('uses the keystore password as the key password when no key password is stored', async () => {
    jest
      .mocked(resolveStoredAndroidKeystoreAsync)
      .mockResolvedValue({ ...KEYSTORE, keyPassword: undefined });

    await createStep().executeAsync();

    expect(await readSigningPropertiesAsync()).toMatchObject({
      'android.injected.signing.key.password': 'store-password',
    });
  });

  it('keeps an empty key password', async () => {
    jest
      .mocked(resolveStoredAndroidKeystoreAsync)
      .mockResolvedValue({ ...KEYSTORE, keyPassword: '' });

    await createStep().executeAsync();

    expect(await readSigningPropertiesAsync()).toMatchObject({
      'android.injected.signing.key.password': '',
    });
  });

  it('escapes the characters that a properties file reads as syntax', async () => {
    jest.mocked(resolveStoredAndroidKeystoreAsync).mockResolvedValue({
      ...KEYSTORE,
      keystorePassword: ' a#b!c=d:e\\f',
      keyAlias: 'clé',
    });

    await createStep().executeAsync();

    expect(await readSigningPropertiesAsync()).toMatchObject({
      'android.injected.signing.store.password': '\\ a\\#b\\!c\\=d\\:e\\\\f',
      'android.injected.signing.key.alias': 'cl\\u00e9',
    });
  });

  it('keeps the properties that the Gradle user home already has', async () => {
    await fs.promises.writeFile(
      path.join(gradleUserHome, 'gradle.properties'),
      'org.gradle.caching=true'
    );

    await createStep().executeAsync();

    await expect(
      fs.promises.readFile(path.join(gradleUserHome, 'gradle.properties'), 'utf8')
    ).resolves.toMatch(/^org\.gradle\.caching=true\nandroid\.injected\.signing\.store\.file=/);
  });

  it('resolves a relative GRADLE_USER_HOME against the working directory of the step, as Gradle does', async () => {
    const step = createStep(undefined, '.gradle-local');

    await step.executeAsync();

    await expect(
      fs.promises.readFile(
        path.join(step.ctx.workingDirectory, '.gradle-local', 'gradle.properties'),
        'utf8'
      )
    ).resolves.toContain('android.injected.signing.key.alias=upload');
  });

  it('registers a build log mask for both passwords, as stored and as written to "gradle.properties"', async () => {
    jest.mocked(resolveStoredAndroidKeystoreAsync).mockResolvedValue({
      ...KEYSTORE,
      keystorePassword: 'store#password',
      keyPassword: 'key password',
    });

    await createStep().executeAsync();

    expect(addBuildLogMask.mock.calls.flat()).toEqual([
      'store#password',
      'store\\#password',
      'key password',
      'key\\ password',
    ]);
  });

  it('logs the output of keytool and keeps it out of the error when keytool cannot read the key', async () => {
    jest.mocked(spawn).mockRejectedValue(
      Object.assign(new Error('keytool exited with non-zero code: 1'), {
        status: 1,
        stdout: 'keytool error: java.lang.Exception: Alias <upload> does not exist\n',
        stderr: 'Picked up JAVA_TOOL_OPTIONS: -Xmx2g\n',
      })
    );

    const step = createStep();
    const promise = step.executeAsync();

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'ANDROID_CREDENTIALS_NOT_USABLE',
      message:
        'EAS cannot read the key "upload" from the stored keystore. The keytool output above has the reason. Check the keystore, its password and the key alias on the Credentials page of the project on expo.dev.',
    });
    expect(step.ctx.logger.error).toHaveBeenCalledWith(
      'keytool error: java.lang.Exception: Alias <upload> does not exist\n\nPicked up JAVA_TOOL_OPTIONS: -Xmx2g'
    );
    await expect(
      fs.promises.access(path.join(gradleUserHome, 'gradle.properties'))
    ).rejects.toThrow();
  });

  it('fails with a system error when keytool is not on the PATH', async () => {
    jest
      .mocked(spawn)
      .mockRejectedValue(Object.assign(new Error('spawn keytool ENOENT'), { code: 'ENOENT' }));
    const promise = createStep().executeAsync();

    await expect(promise).rejects.toBeInstanceOf(SystemError);
    await expect(promise).rejects.toThrow(
      'keytool is not installed or is not available on the worker PATH.'
    );
  });

  it('fails with a system error when a signal stops keytool', async () => {
    jest.mocked(spawn).mockRejectedValue(
      Object.assign(new Error('keytool exited with signal: SIGKILL'), {
        status: null,
        signal: 'SIGKILL',
        stdout: '',
        stderr: '',
      })
    );
    const promise = createStep().executeAsync();

    await expect(promise).rejects.toBeInstanceOf(SystemError);
    await expect(promise).rejects.toThrow(
      'The worker got no exit code from keytool, so the result of the tool is not known. Run the build again, and contact Expo support if it keeps failing.'
    );
  });
});
