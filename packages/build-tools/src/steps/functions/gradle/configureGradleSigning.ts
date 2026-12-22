import { Android, BuildJob, UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import spawn from '@expo/spawn-async';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CustomBuildContext } from '../../../customBuildContext';
import { throwIfToolDidNotFinish } from '../../../utils/processes';
import { resolveStoredAndroidKeystoreAsync } from '../../utils/android/credentials/storedKeystore';
import { resolveGradleUserHome } from '../../utils/android/gradleUserHome';

const KEYSTORE_PASSWORD_ENV = 'EAS_KEYSTORE_PASSWORD';

interface KeystoreSource {
  name: string;
  place: string;
}

export function createConfigureGradleSigningBuildFunction(
  ctx: CustomBuildContext<BuildJob>
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'configure_gradle_signing',
    name: 'Configure Gradle signing',
    __metricsId: 'eas/configure_gradle_signing',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'application_identifier',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'keystore_name',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [BuildStepOutput.createProvider({ id: 'certificate_sha256', required: true })],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { appId } = stepsCtx.global.staticContext.job as Android.Job;
      const keystore = await resolveStoredAndroidKeystoreAsync(ctx.graphqlClient, {
        appId,
        applicationIdentifier: inputs.application_identifier.value as string,
        keystoreName: inputs.keystore_name.value as string | undefined,
      });
      const { certificateSha256 } = await configureGradleSigningAsync(ctx, keystore, {
        gradleUserHome: resolveGradleUserHome(stepsCtx.workingDirectory, env),
        env,
        logger: stepsCtx.logger,
      });
      outputs.certificate_sha256.set(certificateSha256);
    },
  });
}

export async function configureGradleSigningAsync(
  ctx: CustomBuildContext<BuildJob>,
  keystore: Android.Keystore,
  { gradleUserHome, env, logger }: { gradleUserHome: string; env: BuildStepEnv; logger: bunyan }
): Promise<{ certificateSha256: string }> {
  const { keystorePath, certificateSha256 } = await writeKeystoreFileAsync(ctx, keystore, {
    env,
    logger,
  });
  await writeSigningPropertiesAsync(gradleUserHome, keystorePath, keystore);
  logger.info(
    `Gradle signs the build with the key "${keystore.keyAlias}" of ${describeKeystoreSource(ctx).name}. SHA-256 of its certificate: ${certificateSha256}.`
  );
  return { certificateSha256 };
}

export async function writeKeystoreFileAsync(
  ctx: CustomBuildContext<BuildJob>,
  keystore: Android.Keystore,
  { env, logger }: { env: BuildStepEnv; logger: bunyan }
): Promise<{ keystorePath: string; certificateSha256: string }> {
  for (const password of [keystore.keystorePassword, getKeyPassword(keystore)]) {
    ctx.runtimeApi.addBuildLogMask?.(password);
    ctx.runtimeApi.addBuildLogMask?.(escapePropertyValue(password));
  }

  const keystorePath = path.join(
    await fs.promises.mkdtemp(path.join(os.tmpdir(), 'android-keystore-')),
    'keystore'
  );
  await fs.promises.writeFile(keystorePath, Buffer.from(keystore.dataBase64, 'base64'), {
    mode: 0o600,
  });
  const certificateSha256 = await readCertificateSha256Async({
    keystorePath,
    keystorePassword: keystore.keystorePassword,
    keyAlias: keystore.keyAlias,
    source: describeKeystoreSource(ctx),
    env,
    logger,
  });
  return { keystorePath, certificateSha256 };
}

export function describeKeystoreSource({ metadata }: CustomBuildContext<BuildJob>): KeystoreSource {
  return metadata?.credentialsSource === 'local'
    ? { name: 'the keystore of "credentials.json"', place: 'in "credentials.json"' }
    : {
        name: 'the stored keystore',
        place: 'on the Credentials page of the project on expo.dev',
      };
}

async function writeSigningPropertiesAsync(
  gradleUserHome: string,
  keystorePath: string,
  keystore: Android.Keystore
): Promise<void> {
  await fs.promises.mkdir(gradleUserHome, { recursive: true });
  // The Android Gradle plugin signs every variant with these properties, in place of the signing
  // configuration of the project.
  await fs.promises.appendFile(
    path.join(gradleUserHome, 'gradle.properties'),
    `\n${Object.entries({
      'android.injected.signing.store.file': keystorePath,
      'android.injected.signing.store.password': keystore.keystorePassword,
      'android.injected.signing.key.alias': keystore.keyAlias,
      'android.injected.signing.key.password': getKeyPassword(keystore),
    })
      .map(([name, value]) => `${name}=${escapePropertyValue(value)}`)
      .join('\n')}\n`
  );
}

function getKeyPassword({ keyPassword, keystorePassword }: Android.Keystore): string {
  return keyPassword ?? keystorePassword;
}

async function readCertificateSha256Async({
  keystorePath,
  keystorePassword,
  keyAlias,
  source,
  env,
  logger,
}: {
  keystorePath: string;
  keystorePassword: string;
  keyAlias: string;
  source: KeystoreSource;
  env: BuildStepEnv;
  logger: bunyan;
}): Promise<string> {
  const certificatePath = path.join(path.dirname(keystorePath), 'certificate.der');
  try {
    await spawn(
      'keytool',
      [
        '-exportcert',
        '-alias',
        keyAlias,
        '-keystore',
        keystorePath,
        '-storepass:env',
        KEYSTORE_PASSWORD_ENV,
        '-file',
        certificatePath,
      ],
      { stdio: 'pipe', env: { ...env, [KEYSTORE_PASSWORD_ENV]: keystorePassword } }
    );
  } catch (error) {
    throwIfToolDidNotFinish('keytool', error);
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    logger.error([stdout, stderr].join('\n').trim());
    throw new UserError(
      'ANDROID_CREDENTIALS_NOT_USABLE',
      `EAS cannot read the key "${keyAlias}" from ${source.name}. The keytool output above has the reason. Check the keystore, its password and the key alias ${source.place}.`,
      { cause: error }
    );
  }
  return crypto
    .createHash('sha256')
    .update(await fs.promises.readFile(certificatePath))
    .digest('hex');
}

// Gradle reads the file with java.util.Properties: ISO 8859-1, with "\", space, "#", "!", "=" and
// ":" as syntax.
function escapePropertyValue(value: string): string {
  return value
    .replace(/[\\ #!=:]/g, character => `\\${character}`)
    .replace(
      /[^\x20-\x7e]/g,
      character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
    );
}
