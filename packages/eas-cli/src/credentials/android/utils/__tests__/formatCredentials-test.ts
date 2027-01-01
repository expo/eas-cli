import { AndroidFcmVersion } from '../../../../graphql/generated';
import {
  testAndroidAppCredentialsFragment,
  testLegacyAndroidFcmFragment,
} from '../../../__tests__/fixtures-android';
import { jester, testPackageName, testSlug } from '../../../__tests__/fixtures-constants';
import { buildAndroidAppCredentialsJson } from '../formatCredentials';

describe(buildAndroidAppCredentialsJson, () => {
  it('returns the service account of an FCM V1 key without the key', () => {
    const app = {
      account: jester.accounts[0],
      projectName: testSlug,
      androidApplicationIdentifier: testPackageName,
    };
    const androidFcm = {
      ...testLegacyAndroidFcmFragment,
      version: AndroidFcmVersion.V1,
      snippet: {
        projectId: 'test-project',
        serviceAccountEmail: 'fcm@example.com',
        clientId: 'test-client-id',
        keyId: 'test-key-id',
      },
    };

    expect(
      buildAndroidAppCredentialsJson(app, { ...testAndroidAppCredentialsFragment, androidFcm })
    ).toHaveProperty('fcmApiKey', {
      version: 'V1',
      projectIdentifier: 'test-project',
      clientEmail: 'fcm@example.com',
      clientIdentifier: 'test-client-id',
      privateKeyIdentifier: 'test-key-id',
      updatedAt: androidFcm.updatedAt,
    });
  });
});
