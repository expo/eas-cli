import { FakeAndroidCredentials } from '../../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createClassicAppCredentials,
  createGoogleServiceAccountKey,
} from '../../../../credentials/__tests__/fixtures-android';
import { GoogleServiceAccountKeyFragment } from '../../../../graphql/generated';

jest.mock('fs');

const submissions = {
  menu: 'Manage your Google Service Account Key for Play Store Submissions',
  setUp: 'Set up a Google Service Account Key for Play Store Submissions',
  selectExisting: 'Select an existing Google Service Account Key for Play Store Submissions',
  question: 'Select the Google Service Account Key to use for your project:',
  assigned: 'Google Service Account Key assigned to test.com.app for submissions',
  alreadySetUp: 'Google Service Account Key already set up.',
};
const fcmV1 = {
  menu: 'Manage your Google Service Account Key for Push Notifications (FCM V1)',
  setUp: 'Set up a Google Service Account Key for Push Notifications (FCM V1)',
  selectExisting: 'Select an existing Google Service Account Key for Push Notifications (FCM V1)',
  question: 'Select the Google Service Account Key to use for FCM V1:',
  assigned: 'Google Service Account Key assigned to test.com.app for FCM V1',
  alreadySetUp: 'Google Service Account Key for FCM V1 already set up.',
};

const selectNewKey: [string, string] = [
  'Select a Google Service Account Key:',
  'Client Email: new@example.com, Project Id: sdf.sdf.sdf',
];

const uploadedKeyFile = JSON.stringify({
  type: 'service_account',
  private_key_id: 'uploaded',
  private_key: 'SECRET',
  client_email: 'uploaded@example.com',
});

/** Runs one action of the menu for a purpose, and then closes the menu. */
async function runMenuActionAsync(
  credentials: FakeAndroidCredentials,
  { menu }: typeof submissions,
  action: string,
  answers: [string, string][],
  files?: Record<string, string>
): Promise<string> {
  const { stdout, stderr, exitCode } = await runEasAsync('credentials:android', [], {
    server: new FakeEasServer(credentials),
    files,
    answers: [
      ['What do you want to do?', 'Google Service Account'],
      ['What do you want to do?', menu],
      ['What do you want to do?', action],
      ...answers,
      ['What do you want to do?', 'Go back'],
      ['What do you want to do?', 'Exit'],
    ],
  });
  expect(exitCode).toBe(0);
  return stdout + stderr;
}

/** The private key IDs that the apps on EAS use. */
function getLinkedKeys(credentials: FakeAndroidCredentials): Record<string, object> {
  return Object.fromEntries(
    Object.entries(credentials.appCredentials).map(([applicationId, appCredentials]) => [
      applicationId,
      {
        submissions: appCredentials.googleServiceAccountKeyForSubmissions?.privateKeyIdentifier,
        fcmV1: appCredentials.googleServiceAccountKeyForFcmV1?.privateKeyIdentifier,
      },
    ])
  );
}

describe('Google Service Account Key menu', () => {
  /** Creates 2 apps. One has the given keys, and the other must not change. */
  function createCredentials(keys: {
    submissions?: string;
    fcmV1?: string;
  }): FakeAndroidCredentials {
    const createKey = (id?: string): GoogleServiceAccountKeyFragment | null =>
      id ? createGoogleServiceAccountKey(id) : null;
    return new FakeAndroidCredentials(
      {
        'com.example.other': createAppCredentials({
          id: 'other-app',
          googleServiceAccountKeyForSubmissions: createKey('other-submissions'),
          googleServiceAccountKeyForFcmV1: createKey('other-fcm'),
        }),
        'test.com.app': createAppCredentials({
          id: 'test-app',
          googleServiceAccountKeyForSubmissions: createKey(keys.submissions),
          googleServiceAccountKeyForFcmV1: createKey(keys.fcmV1),
        }),
      },
      null,
      { jester: [createGoogleServiceAccountKey('unused'), createGoogleServiceAccountKey('new')] }
    );
  }

  const otherApp = { submissions: 'other-submissions', fcmV1: 'other-fcm' };

  it.each([
    ['submissions', submissions, { fcmV1: 'old-fcm' }, { submissions: 'new', fcmV1: 'old-fcm' }],
    [
      'FCM V1',
      fcmV1,
      { submissions: 'old-submissions' },
      { submissions: 'old-submissions', fcmV1: 'new' },
    ],
  ])('sets up the selected key for %s only once', async (_, purpose, before, after) => {
    const credentials = createCredentials(before);

    const firstRun = await runMenuActionAsync(credentials, purpose, purpose.setUp, [
      [purpose.question, '[Choose an existing key]'],
      selectNewKey,
    ]);
    expect(firstRun).toContain(purpose.assigned);
    expect(getLinkedKeys(credentials)).toEqual({
      'com.example.other': otherApp,
      'test.com.app': after,
    });

    const secondRun = await runMenuActionAsync(credentials, purpose, purpose.setUp, []);
    expect(secondRun).toContain(purpose.alreadySetUp);
    expect(getLinkedKeys(credentials)).toEqual({
      'com.example.other': otherApp,
      'test.com.app': after,
    });
  });

  it.each([
    ['submissions', submissions, { submissions: 'new', fcmV1: 'old-fcm' }],
    ['FCM V1', fcmV1, { submissions: 'old-submissions', fcmV1: 'new' }],
  ])('replaces the key for %s with the selected key', async (_, purpose, after) => {
    const credentials = createCredentials({ submissions: 'old-submissions', fcmV1: 'old-fcm' });

    const output = await runMenuActionAsync(credentials, purpose, purpose.selectExisting, [
      selectNewKey,
    ]);

    expect(output).toContain(purpose.assigned);
    expect(getLinkedKeys(credentials)).toEqual({
      'com.example.other': otherApp,
      'test.com.app': after,
    });
  });

  it('sets up the key file of the project when the account has no keys', async () => {
    const credentials = new FakeAndroidCredentials();

    const output = await runMenuActionAsync(
      credentials,
      submissions,
      submissions.setUp,
      [['Would you like to use this file?', 'yes']],
      { 'service-account.json': uploadedKeyFile }
    );

    expect(getLinkedKeys(credentials)).toEqual({ 'test.com.app': { submissions: 'uploaded' } });
    expect(output).not.toContain('SECRET');
  });

  it('uploads and sets up a new key when the person does not want an existing key', async () => {
    const credentials = createCredentials({ fcmV1: 'old-fcm' });

    const output = await runMenuActionAsync(
      credentials,
      submissions,
      submissions.setUp,
      [
        [submissions.question, '[Upload a new service account key]'],
        ['Path to Google Service Account file:', '../new-key.json'],
      ],
      { '../new-key.json': uploadedKeyFile }
    );

    expect(getLinkedKeys(credentials)).toEqual({
      'com.example.other': otherApp,
      'test.com.app': { submissions: 'uploaded', fcmV1: 'old-fcm' },
    });
    expect(
      credentials.googleServiceAccountKeys.jester.map(key => key.privateKeyIdentifier)
    ).toEqual(['unused', 'new', 'uploaded']);
    expect(output).not.toContain('SECRET');
  });

  it('copies classic credentials only once when it also sets up a key', async () => {
    const credentials = new FakeAndroidCredentials({}, createClassicAppCredentials(), {
      jester: [createGoogleServiceAccountKey('new')],
    });

    const output = await runMenuActionAsync(credentials, fcmV1, fcmV1.selectExisting, [
      selectNewKey,
    ]);

    expect(output.match(/copying to EAS/g)).toHaveLength(1);
    expect(credentials.appCredentials).toMatchObject({
      'test.com.app': {
        androidFcm: { credential: 'SECRET-FCM-API-KEY' },
        androidAppBuildCredentialsList: [{ androidKeystore: { keyAlias: 'Classic-alias' } }],
        googleServiceAccountKeyForFcmV1: { privateKeyIdentifier: 'new' },
      },
    });
  });
});
