import { Android } from '@expo/eas-build-job';
import { Client } from '@urql/core';
import nullthrows from 'nullthrows';

import { resolveStoredAndroidKeystoreAsync } from './storedKeystore';

export interface CredentialsSettingTexts {
  settingWithoutCredentials: string;
  howToUseKeystore: string;
}

export function describeCredentialsSetting({
  builder,
}: Pick<Android.Job, 'builder'>): CredentialsSettingTexts {
  return builder
    ? {
        settingWithoutCredentials: '"credentials: none"',
        howToUseKeystore: 'set "credentials: remote" to sign with the keystore stored on EAS',
      }
    : {
        settingWithoutCredentials: '"withoutCredentials": true in the build profile',
        howToUseKeystore:
          'remove "withoutCredentials" from the build profile to sign with the credentials of the app',
      };
}

export async function findKeystoreOfJobAsync(
  graphqlClient: Client,
  { builder, credentials, appId, appIdentifier, keystoreName, secrets }: Android.Job
): Promise<Android.Keystore | undefined> {
  if (!builder) {
    return secrets?.buildCredentials?.keystore;
  }
  return credentials === 'remote'
    ? await resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId,
        applicationIdentifier: nullthrows(
          appIdentifier,
          'The job signs the app, but it has no "app_identifier".'
        ),
        keystoreName,
      })
    : undefined;
}
