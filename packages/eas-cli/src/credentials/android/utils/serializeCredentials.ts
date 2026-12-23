import {
  AndroidAppBuildCredentialsFragment,
  AndroidFcmFragment,
  AndroidFcmVersion,
  CommonAndroidAppCredentialsFragment,
  FcmSnippetLegacy,
  FcmSnippetV1,
  GoogleServiceAccountKeyFragment,
} from '../../../graphql/generated';
import { sortBuildCredentials } from '../actions/BuildCredentialsUtils';
import { AppLookupParams } from '../api/GraphqlClient';

/**
 * Converts Android credentials to the public `--json` output.
 *
 * The GraphQL fragments contain secrets (keystore, passwords, FCM API key). Each function in this
 * file must list the fields that it returns. Never spread or return a fragment.
 */
export function serializeAndroidAppCredentials(
  { projectName, androidApplicationIdentifier }: AppLookupParams,
  appCredentials: CommonAndroidAppCredentialsFragment | null
): object {
  return {
    projectName,
    applicationIdentifier: androidApplicationIdentifier,
    buildCredentials: sortBuildCredentials([
      ...(appCredentials?.androidAppBuildCredentialsList ?? []),
    ]).map(serializeAndroidBuildCredentials),
    fcmApiKey: serializeFcm(appCredentials?.androidFcm),
    googleServiceAccountKeyForFcmV1: serializeGoogleServiceAccountKey(
      appCredentials?.googleServiceAccountKeyForFcmV1
    ),
    googleServiceAccountKeyForSubmissions: serializeGoogleServiceAccountKey(
      appCredentials?.googleServiceAccountKeyForSubmissions
    ),
  };
}

export function serializeAndroidBuildCredentials({
  name,
  isDefault,
  androidKeystore,
}: AndroidAppBuildCredentialsFragment): object {
  const keystore = androidKeystore && {
    type: androidKeystore.type,
    keyAlias: androidKeystore.keyAlias,
    md5CertificateFingerprint: androidKeystore.md5CertificateFingerprint ?? null,
    sha1CertificateFingerprint: androidKeystore.sha1CertificateFingerprint ?? null,
    sha256CertificateFingerprint: androidKeystore.sha256CertificateFingerprint ?? null,
    updatedAt: androidKeystore.updatedAt,
  };
  return { name, isDefault, keystore: keystore ?? null };
}

function serializeGoogleServiceAccountKey(
  key: GoogleServiceAccountKeyFragment | null | undefined
): object | null {
  if (!key) {
    return null;
  }
  return {
    projectIdentifier: key.projectIdentifier,
    clientEmail: key.clientEmail,
    clientIdentifier: key.clientIdentifier,
    privateKeyIdentifier: key.privateKeyIdentifier,
    updatedAt: key.updatedAt,
  };
}

function serializeFcm(fcm: AndroidFcmFragment | null | undefined): object | null {
  if (!fcm) {
    return null;
  }
  const { version, updatedAt } = fcm;
  if (version === AndroidFcmVersion.Legacy) {
    const { firstFourCharacters, lastFourCharacters } = fcm.snippet as FcmSnippetLegacy;
    return { version, firstFourCharacters, lastFourCharacters, updatedAt };
  }
  const { projectId, serviceAccountEmail, clientId, keyId } = fcm.snippet as FcmSnippetV1;
  return {
    version,
    projectIdentifier: projectId,
    clientEmail: serviceAccountEmail,
    clientIdentifier: clientId ?? null,
    privateKeyIdentifier: keyId,
    updatedAt,
  };
}
