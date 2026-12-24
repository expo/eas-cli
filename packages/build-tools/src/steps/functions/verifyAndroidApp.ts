import { Android, Builder, UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import spawn from '@expo/spawn-async';
import { XMLParser } from 'fast-xml-parser';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { AppMetadata } from './updateRemoteBuildMetadata';
import { parseAaptOutput } from './updateResolvedVersion';
import { throwIfToolDidNotFinish } from '../../utils/processes';
import { AndroidArtifactType, detectAndroidArtifactTypeAsync } from '../utils/android/appArtifact';
import {
  CredentialsSettingTexts,
  describeCredentialsSetting,
} from '../utils/android/credentials/jobKeystore';

interface ArtifactInfo extends AppMetadata {
  debuggable: boolean;
}

interface Artifact {
  path: string;
  name: string;
  type: AndroidArtifactType;
  info: ArtifactInfo;
}

interface AabManifest {
  '@_package'?: string;
  '@_android:versionName'?: string;
  '@_android:versionCode'?: string;
  application?: { '@_android:label'?: string; '@_android:debuggable'?: string };
}

type Distribution = NonNullable<Android.Job['distribution']>;

interface VerifyAndroidAppTexts extends CredentialsSettingTexts {
  howToSelectApplication: string;
  keystore: string;
  howToSignWithKeystore: string;
}

const ARTIFACT_TYPE_BY_DISTRIBUTION: Record<Distribution, AndroidArtifactType> = {
  store: 'aab',
  internal: 'apk',
};

const CERTIFICATE_READERS = {
  apk: {
    tool: 'apksigner',
    args: ['verify', '--print-certs'],
    digestPattern: /^Signer .+ certificate SHA-256 digest: ([0-9a-f]+)$/gm,
  },
  aab: {
    tool: 'keytool',
    args: ['-printcert', '-jarfile'],
    digestPattern: /^\s*SHA256: ([0-9A-F:]+)$/gm,
  },
};

const HOW_TO_SIGN_WITH_THE_STORED_KEYSTORE =
  'EAS wrote the signing properties of the stored keystore to "gradle.properties" in the Gradle user home. If "gradle_command" sets another Gradle user home ("-g" or "--gradle-user-home"), remove that option. If the project must sign the build itself, set "credentials: none".';

export function createVerifyAndroidAppBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'verify_android_app',
    name: 'Verify the build artifacts',
    __metricsId: 'eas/verify_android_app',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'artifact_paths',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'distribution',
        required: true,
        allowedValues: Object.keys(ARTIFACT_TYPE_BY_DISTRIBUTION),
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_identifier',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_certificate_sha256',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_build_number',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [
      BuildStepOutput.createProvider({ id: 'app_name', required: false }),
      BuildStepOutput.createProvider({ id: 'application_identifier', required: false }),
      BuildStepOutput.createProvider({ id: 'app_version', required: false }),
      BuildStepOutput.createProvider({ id: 'build_number', required: false }),
    ],
    fn: async (stepsCtx, { inputs, outputs }) => {
      const distribution = inputs.distribution.value as Distribution;
      const [{ appName, appIdentifier, appVersion, appBuildVersion }] = await verifyAndroidAppAsync(
        {
          artifactPaths: (inputs.artifact_paths.value as string).split('\n').filter(Boolean),
          distribution,
          expectedIdentifier: inputs.expected_identifier.value as string | undefined,
          expectedCertificateSha256: inputs.expected_certificate_sha256.value as string | undefined,
          expectedBuildNumber: inputs.expected_build_number.value as string | undefined,
          texts: {
            howToSelectApplication: `Set "gradle_command" to a task that names one module and one variant, such as ":app:${
              distribution === 'store' ? 'bundle' : 'assemble'
            }PaidRelease". To build another application, add a build job for it.`,
            keystore: 'the keystore stored on EAS',
            howToSignWithKeystore: HOW_TO_SIGN_WITH_THE_STORED_KEYSTORE,
            ...describeCredentialsSetting({ builder: Builder.GRADLE }),
          },
          repositoryDirectory: stepsCtx.global.projectTargetDirectory,
          logger: stepsCtx.logger,
        }
      );
      outputs.app_name.set(appName);
      outputs.application_identifier.set(appIdentifier);
      outputs.app_version.set(appVersion);
      outputs.build_number.set(appBuildVersion);
    },
  });
}

export async function verifyAndroidAppAsync({
  artifactPaths,
  distribution,
  expectedIdentifier,
  expectedCertificateSha256,
  expectedBuildNumber,
  texts,
  repositoryDirectory,
  logger,
}: {
  artifactPaths: string[];
  distribution?: Distribution;
  expectedIdentifier?: string;
  expectedCertificateSha256?: string;
  expectedBuildNumber?: string;
  texts: VerifyAndroidAppTexts;
  repositoryDirectory: string;
  logger: bunyan;
}): Promise<ArtifactInfo[]> {
  const expectedArtifactType = distribution && ARTIFACT_TYPE_BY_DISTRIBUTION[distribution];
  const artifacts: Artifact[] = [];
  for (const artifactPath of artifactPaths) {
    const artifactName = path.relative(repositoryDirectory, artifactPath);
    const artifactType = await detectAndroidArtifactTypeAsync(artifactPath);
    artifacts.push({
      path: artifactPath,
      name: artifactName,
      type: artifactType,
      info:
        artifactType === 'aab'
          ? await readAabInfoAsync(artifactPath)
          : await readApkInfoAsync(artifactPath),
    });
  }

  const applicationIdentifiers = new Set(artifacts.map(({ info }) => info.appIdentifier));
  if (applicationIdentifiers.size > 1) {
    throw new UserError(
      'ANDROID_ARTIFACTS_OF_SEVERAL_APPLICATIONS',
      `The build produced artifacts of more than one application: ${artifacts
        .map(({ name, info }) => `"${name}" (${info.appIdentifier})`)
        .join(', ')}. A build job builds one application. ${texts.howToSelectApplication}`
    );
  }
  const [applicationIdentifier] = applicationIdentifiers;
  if (expectedIdentifier && applicationIdentifier !== expectedIdentifier) {
    throw new UserError(
      'ANDROID_ARTIFACT_IDENTIFIER_MISMATCH',
      `The build produced the application "${applicationIdentifier}", but "app_identifier" is "${expectedIdentifier}". Set "app_identifier" to "${applicationIdentifier}", or set "gradle_command" to the task that builds "${expectedIdentifier}".`
    );
  }

  for (const artifact of artifacts) {
    if (expectedArtifactType && artifact.type !== expectedArtifactType) {
      logger.warn(
        artifact.type === 'apk'
          ? `The build artifact "${artifact.name}" is an APK, and a build with "distribution: store" is expected to produce AABs. To build AABs only, set "gradle_command" to a bundle task, such as "bundleRelease". To build APKs, set "distribution: internal".`
          : `The build artifact "${artifact.name}" is an AAB, and a build with "distribution: internal" is expected to produce APKs, because a device cannot install an AAB. To build APKs only, set "gradle_command" to an assemble task, such as "assembleRelease". To build AABs, set "distribution: store".`
      );
    } else if (artifact.type === 'aab' && artifact.info.debuggable) {
      logger.warn(
        `The build artifact "${artifact.name}" is debuggable, and Google Play does not accept a debuggable AAB. Set "gradle_command" to the bundle task of a variant that is not debuggable, such as "bundleRelease".`
      );
    }

    const certificateSha256s = await readCertificateSha256sAsync(logger, artifact);
    if (expectedCertificateSha256) {
      if (certificateSha256s.length === 0) {
        throw new UserError(
          'ANDROID_ARTIFACT_SIGNATURE_NOT_VERIFIED',
          `EAS could not verify a signature in the build artifact "${artifact.name}". ${texts.howToSignWithKeystore}`
        );
      }
      if (!certificateSha256s.includes(expectedCertificateSha256)) {
        throw new UserError(
          'ANDROID_ARTIFACT_CERTIFICATE_MISMATCH',
          `The build artifact "${artifact.name}" is signed with the certificate ${certificateSha256s.join(', ')} (SHA-256), and the certificate of ${texts.keystore} is ${expectedCertificateSha256}. ${texts.howToSignWithKeystore}`
        );
      }
    } else if (certificateSha256s.length === 0) {
      const [requirement, otherOption] =
        artifact.type === 'aab'
          ? ['an AAB must be signed before it is uploaded to Google Play', '']
          : [
              'a device installs only an APK with a valid signature',
              ', set "gradle_command" to a debug task such as "assembleDebug"',
            ];
      logger.warn(
        `EAS could not verify a signature in the build artifact "${artifact.name}", and ${requirement}. With ${texts.settingWithoutCredentials} the project signs the build: add a signing configuration to the build type${otherOption}, or ${texts.howToUseKeystore}.`
      );
    }
    if (
      artifact.type === 'aab' &&
      certificateSha256s.length > 0 &&
      (await hasUnsignedEntriesAsync(artifact.path))
    ) {
      const message = `The build artifact "${artifact.name}" has files that its signature does not cover. Most likely a task of the Gradle build changed the AAB after the Android Gradle plugin signed it. Remove that task, or run it before the signing task, such as "signReleaseBundle". To find the files, run "jarsigner -verify -verbose" on the AAB.`;
      if (expectedCertificateSha256) {
        throw new UserError('ANDROID_ARTIFACT_PARTIALLY_SIGNED', message);
      }
      logger.warn(message);
    }

    if (expectedBuildNumber && artifact.info.appBuildVersion !== expectedBuildNumber) {
      logger.warn(
        `EAS set the version code to ${expectedBuildNumber}, but the build artifact "${artifact.name}" has ${
          artifact.info.appBuildVersion ?? 'no version code'
        }. The build of the project does not use the number that EAS set. To use the version code that EAS set, remove the code in the Gradle build files that sets the version code of a build output, such as "versionCodeOverride". To build with the version code of the project, set "auto_increment: false".`
      );
    }
    logger.info(
      `Checked "${artifact.name}": ${artifact.info.appIdentifier}${
        artifact.info.debuggable ? ' (debuggable)' : ''
      }, ${
        certificateSha256s.length === 0
          ? 'signature not verified'
          : `signed with the certificate ${certificateSha256s.join(', ')} (SHA-256)`
      }.`
    );
  }

  return artifacts.map(({ info }) => info);
}

async function readApkInfoAsync(apkPath: string): Promise<ArtifactInfo> {
  const badging = await dumpArtifactAsync(apkPath, 'aapt2', ['dump', 'badging', apkPath]);
  return {
    appName: /^application-label:'(.*)'$/m.exec(badging)?.[1],
    appIdentifier: /^package: name='([^']+)'/m.exec(badging)?.[1],
    ...parseAaptOutput(badging),
    debuggable: /^application-debuggable$/m.test(badging),
  };
}

async function readAabInfoAsync(aabPath: string): Promise<ArtifactInfo> {
  const manifestXml = await dumpArtifactAsync(aabPath, 'bundletool', [
    'dump',
    'manifest',
    '--bundle',
    aabPath,
  ]);
  const { manifest } = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' }).parse(
    manifestXml
  ) as { manifest?: AabManifest };
  const label = manifest?.application?.['@_android:label'];
  return {
    appName: label === undefined ? undefined : await resolveAabLabelAsync(aabPath, label),
    appIdentifier: manifest?.['@_package'],
    appVersion: manifest?.['@_android:versionName'],
    appBuildVersion: manifest?.['@_android:versionCode'],
    debuggable: manifest?.application?.['@_android:debuggable'] === 'true',
  };
}

async function resolveAabLabelAsync(aabPath: string, label: string): Promise<string | undefined> {
  if (!label.startsWith('@')) {
    return label;
  }
  if (!label.startsWith('@string/')) {
    return undefined;
  }
  const values = await dumpArtifactAsync(aabPath, 'bundletool', [
    'dump',
    'resources',
    '--bundle',
    aabPath,
    '--resource',
    label.slice(1),
    '--values',
  ]);
  return /^\s*\(default\) - \[STR\] "(.*)"$/m.exec(values)?.[1];
}

async function dumpArtifactAsync(
  artifactPath: string,
  tool: string,
  args: string[]
): Promise<string> {
  try {
    return (await spawn(tool, args, { stdio: 'pipe' })).stdout;
  } catch (error) {
    throwIfToolDidNotFinish(tool, error);
    throw new UserError(
      'ANDROID_ARTIFACT_NOT_READABLE',
      `EAS cannot read the build artifact "${path.basename(artifactPath)}" with ${tool}. Check that the build produces a valid application archive.`,
      { cause: error }
    );
  }
}

async function readCertificateSha256sAsync(
  logger: bunyan,
  { path: artifactPath, type: artifactType }: Pick<Artifact, 'path' | 'type'>
): Promise<string[]> {
  const { tool, args, digestPattern } = CERTIFICATE_READERS[artifactType];
  let stdout: string;
  try {
    ({ stdout } = await spawn(tool, [...args, artifactPath], { stdio: 'pipe' }));
  } catch (error) {
    throwIfToolDidNotFinish(tool, error);
    logger.info(
      `${tool} did not verify a signature in "${path.basename(artifactPath)}":\n${getToolOutput(error)}`
    );
    return [];
  }
  return [...stdout.matchAll(digestPattern)].map(([, digest]) =>
    digest.replaceAll(':', '').toLowerCase()
  );
}

// "jarsigner -verify -strict" adds 16 to its exit code when the jar has entries without a
// signature. It sets other bits for a valid AAB too, such as 4 for a certificate that signed itself.
const JARSIGNER_UNSIGNED_ENTRIES_EXIT_CODE_BIT = 16;
const JARSIGNER_FAILED_EXIT_CODE = 1;
// The Android Gradle plugin signs an AAB with SHA-1 for a DSA key. The JDK lists SHA-1 in this
// security property, and jarsigner reads a signature of a listed algorithm as no signature.
const JARSIGNER_SECURITY_PROPERTIES = 'jdk.jar.disabledAlgorithms=\n';

async function hasUnsignedEntriesAsync(aabPath: string): Promise<boolean> {
  const securityPropertiesDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'jarsigner-')
  );
  const securityPropertiesPath = path.join(securityPropertiesDirectory, 'java.security');
  await fs.promises.writeFile(securityPropertiesPath, JARSIGNER_SECURITY_PROPERTIES);
  try {
    await spawn(
      'jarsigner',
      ['-verify', '-strict', `-J-Djava.security.properties=${securityPropertiesPath}`, aabPath],
      { stdio: 'pipe' }
    );
    return false;
  } catch (error) {
    throwIfToolDidNotFinish('jarsigner', error);
    const { status } = error as { status: number };
    if (status === JARSIGNER_FAILED_EXIT_CODE) {
      throw new UserError(
        'ANDROID_ARTIFACT_NOT_READABLE',
        `EAS cannot read the build artifact "${path.basename(aabPath)}" with jarsigner. Check that the build produces a valid application archive. jarsigner output:\n${getToolOutput(error)}`,
        { cause: error }
      );
    }
    return (status & JARSIGNER_UNSIGNED_ENTRIES_EXIT_CODE_BIT) !== 0;
  } finally {
    await fs.promises.rm(securityPropertiesDirectory, { recursive: true, force: true });
  }
}

function getToolOutput(error: unknown): string {
  const { stdout, stderr } = error as { stdout?: string; stderr?: string };
  return [stdout, stderr].join('\n').trim();
}
