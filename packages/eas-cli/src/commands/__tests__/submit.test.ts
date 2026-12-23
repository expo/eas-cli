import { FakeAndroidCredentials } from '../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../__tests__/commands/fakeEasServer';
import { FakeSubmissions } from '../../__tests__/commands/fakeSubmissions';
import { runEasAsync } from '../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createClassicAppCredentials,
  createGoogleServiceAccountKey,
} from '../../credentials/__tests__/fixtures-android';

jest.mock('fs');

const argv = ['-p', 'android', '--url', 'https://example.com/app.aab', '--no-wait'];

describe('eas submit -p android --non-interactive', () => {
  it('submits with the key for submissions that the app already has on EAS', async () => {
    const submissions = new FakeSubmissions();
    const credentials = new FakeAndroidCredentials({
      'test.com.app': createAppCredentials({
        googleServiceAccountKeyForSubmissions: createGoogleServiceAccountKey('linked'),
        googleServiceAccountKeyForFcmV1: createGoogleServiceAccountKey('fcm'),
      }),
    });

    const { stdout, stderr, exitCode } = await runEasAsync(
      'submit',
      [...argv, '--non-interactive'],
      { server: new FakeEasServer(credentials, submissions) }
    );

    expect(submissions.keyIds).toEqual(['linked-id']);
    expect(stdout).toContain('Account Email:  linked@example.com');
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(0);
  });

  it('fails and explains why when the app has no key for submissions', async () => {
    const submissions = new FakeSubmissions();
    const credentials = new FakeAndroidCredentials({}, null, {
      jester: [createGoogleServiceAccountKey('unused')],
    });

    const { stderr, exitCode } = await runEasAsync('submit', [...argv, '--non-interactive'], {
      server: new FakeEasServer(credentials, submissions),
    });

    expect(stderr).toContain(
      'Google Service Account Keys cannot be set up in --non-interactive mode.'
    );
    expect(exitCode).toBe(1);
    expect(submissions.keyIds).toEqual([]);
    expect(credentials.appCredentials).toEqual({});
  });
});

describe('eas submit -p android for an app that has only classic credentials', () => {
  const selectSecondKey: [string, string][] = [
    ['Select the Google Service Account Key to use for your project:', '[Choose an existing key]'],
    [
      'Select a Google Service Account Key:',
      'Client Email: second@example.com, Project Id: sdf.sdf.sdf',
    ],
  ];
  let credentials: FakeAndroidCredentials;
  let submissions: FakeSubmissions;
  let server: FakeEasServer;

  beforeEach(() => {
    credentials = new FakeAndroidCredentials({}, createClassicAppCredentials(), {
      jester: [createGoogleServiceAccountKey('first'), createGoogleServiceAccountKey('second')],
    });
    submissions = new FakeSubmissions();
    server = new FakeEasServer(credentials, submissions);
  });

  it('copies the classic credentials to EAS and submits with the selected Google Service Account Key', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync('submit', argv, {
      server,
      answers: selectSecondKey,
    });

    expect(credentials.appCredentials).toMatchObject({
      'test.com.app': {
        androidFcm: { credential: 'SECRET-FCM-API-KEY' },
        androidAppBuildCredentialsList: [
          { isDefault: true, androidKeystore: { keyAlias: 'Classic-alias' } },
        ],
        googleServiceAccountKeyForSubmissions: { privateKeyIdentifier: 'second' },
      },
    });
    expect(submissions.keyIds).toEqual(['second-id']);
    expect(stdout).toContain('Account Email:  second@example.com');
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(0);
  });

  it('warns when EAS refuses the classic keystore, copies the FCM key, and submits', async () => {
    credentials.refused.push('SECRET+KEYSTORE/');

    const { stdout, stderr, exitCode } = await runEasAsync('submit', argv, {
      server,
      answers: selectSecondKey,
    });

    expect(stdout + stderr).toContain('EAS refused the classic keystore of this app');
    expect(stdout + stderr).not.toContain('SECRET');
    expect(credentials.appCredentials).toMatchObject({
      'test.com.app': {
        androidFcm: { credential: 'SECRET-FCM-API-KEY' },
        androidAppBuildCredentialsList: [],
        googleServiceAccountKeyForSubmissions: { privateKeyIdentifier: 'second' },
      },
    });
    expect(submissions.keyIds).toEqual(['second-id']);
    expect(exitCode).toBe(0);
  });

  it('fails when EAS cannot copy the FCM key, and a second run copies it and submits', async () => {
    server.failOn('CreateAndroidFcmMutation', { times: 1 });
    const firstRun = await runEasAsync('submit', argv, { server, answers: selectSecondKey });

    expect(firstRun.stderr).toContain('EAS server error');
    expect(firstRun.exitCode).toBe(1);
    // If EAS had Android credentials for the app now, the second run would not copy the FCM key.
    expect(credentials.appCredentials).toEqual({});
    expect(submissions.keyIds).toEqual([]);

    const secondRun = await runEasAsync('submit', argv, { server, answers: selectSecondKey });

    expect(secondRun.exitCode).toBe(0);
    expect(credentials.appCredentials).toMatchObject({
      'test.com.app': {
        androidFcm: { credential: 'SECRET-FCM-API-KEY' },
        androidAppBuildCredentialsList: [{ androidKeystore: { keyAlias: 'Classic-alias' } }],
        googleServiceAccountKeyForSubmissions: { privateKeyIdentifier: 'second' },
      },
    });
    expect(submissions.keyIds).toEqual(['second-id']);
  });
});
