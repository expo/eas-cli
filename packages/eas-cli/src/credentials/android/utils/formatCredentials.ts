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
 * The fragments contain secrets (keystore, passwords, FCM API key), so the functions in this file
 * list each field that they return. Never return or spread a fragment.
 */
export function buildAndroidAppCredentialsJson(
  { projectName, androidApplicationIdentifier }: AppLookupParams,
  appCredentials: CommonAndroidAppCredentialsFragment | null
): object {
  const fcm = appCredentials?.androidFcm;
  const keyForFcmV1 = appCredentials?.googleServiceAccountKeyForFcmV1;
  const keyForSubmissions = appCredentials?.googleServiceAccountKeyForSubmissions;
  return {
    projectName,
    applicationIdentifier: androidApplicationIdentifier,
    buildCredentials: sortBuildCredentials(
      appCredentials?.androidAppBuildCredentialsList ?? []
    ).map(buildAndroidBuildCredentialsJson),
    fcmApiKey: fcm ? buildFcmApiKeyJson(fcm) : null,
    googleServiceAccountKeyForFcmV1: keyForFcmV1
      ? buildGoogleServiceAccountKeyJson(keyForFcmV1)
      : null,
    googleServiceAccountKeyForSubmissions: keyForSubmissions
      ? buildGoogleServiceAccountKeyJson(keyForSubmissions)
      : null,
  };
}

export function buildAndroidBuildCredentialsJson({
  name,
  isDefault,
  androidKeystore,
}: AndroidAppBuildCredentialsFragment): object {
  return {
    name,
    isDefault,
    keystore: androidKeystore
      ? {
          type: androidKeystore.type,
          keyAlias: androidKeystore.keyAlias,
          md5CertificateFingerprint: androidKeystore.md5CertificateFingerprint,
          sha1CertificateFingerprint: androidKeystore.sha1CertificateFingerprint,
          sha256CertificateFingerprint: androidKeystore.sha256CertificateFingerprint,
          updatedAt: androidKeystore.updatedAt,
        }
      : null,
  };
}

export function buildFcmApiKeyJson({ version, snippet, updatedAt }: AndroidFcmFragment): object {
  if (version === AndroidFcmVersion.Legacy) {
    const { firstFourCharacters, lastFourCharacters } = snippet as FcmSnippetLegacy;
    return { version, firstFourCharacters, lastFourCharacters, updatedAt };
  }
  const { projectId, serviceAccountEmail, clientId, keyId } = snippet as FcmSnippetV1;
  return {
    version,
    projectIdentifier: projectId,
    clientEmail: serviceAccountEmail,
    clientIdentifier: clientId,
    privateKeyIdentifier: keyId,
    updatedAt,
  };
}

export function buildGoogleServiceAccountKeyJson({
  projectIdentifier,
  clientEmail,
  clientIdentifier,
  privateKeyIdentifier,
  updatedAt,
}: GoogleServiceAccountKeyFragment): object {
  return { projectIdentifier, clientEmail, clientIdentifier, privateKeyIdentifier, updatedAt };
}
