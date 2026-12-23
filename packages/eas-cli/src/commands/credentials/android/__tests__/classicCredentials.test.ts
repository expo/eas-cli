import { GraphQLError } from 'graphql';

import { FakeAndroidCredentials } from '../../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../../__tests__/commands/runEasAsync';
import { createClassicAppCredentials } from '../../../../credentials/__tests__/fixtures-android';
import { testAppJson } from '../../../../credentials/__tests__/fixtures-constants';
import { CommonAndroidAppCredentialsFragment } from '../../../../graphql/generated';

jest.mock('fs');

type Answer = [message: string, answer: string];

const select = (choice: string): Answer => ['What do you want to do?', choice];
const keystoreMenu = select('Keystore: Manage everything needed to build your project');
const fcmMenu = select('Push Notifications (Legacy): Manage your FCM (Legacy) API Key');
const appConfig = (): object => ({ ...testAppJson, android: { package: 'com.example.app' } });

describe('Android credentials menu, for an app with classic credentials', () => {
  let credentials: FakeAndroidCredentials;
  let server: FakeEasServer;

  beforeEach(() => {
    setUpServer(createClassicAppCredentials());
  });

  function setUpServer(classicAppCredentials?: CommonAndroidAppCredentialsFragment): void {
    credentials = new FakeAndroidCredentials({}, classicAppCredentials);
    server = new FakeEasServer(credentials);
  }

  async function runMenuAsync(...answers: Answer[]): Promise<{ output: string; exitCode: number }> {
    const { stdout, stderr, exitCode } = await runEasAsync('credentials:android', [], {
      server,
      appConfig,
      files: {
        'release.jks': 'release keystore',
        'credentials.json': JSON.stringify({
          android: {
            keystore: {
              keystorePath: 'release.jks',
              keystorePassword: 'SECRET',
              keyAlias: 'release-alias',
              keyPassword: 'SECRET',
            },
          },
        }),
      },
      stdin: 'x',
      answers,
    });
    return { output: stdout + stderr, exitCode };
  }

  it('copies them to EAS without a question and without secrets in the output', async () => {
    const { output, exitCode } = await runMenuAsync(select('Exit'));

    expect(output).toContain('Credentials copied to EAS.');
    expect(output).not.toContain('SECRET');
    expect(exitCode).toBe(0);
    expect(credentials.appCredentials['com.example.app']).toMatchObject({
      androidFcm: { credential: 'SECRET-FCM-API-KEY' },
      androidAppBuildCredentialsList: [
        { isDefault: true, androidKeystore: { keyAlias: 'Classic-alias' } },
      ],
    });
  });

  it('changes nothing on EAS when the app has no classic credentials', async () => {
    setUpServer();
    const { output } = await runMenuAsync(select('Exit'));

    expect(output).toContain('No credentials set up yet!');
    expect(credentials.appCredentials).toEqual({});
  });

  it('warns once when it opens and EAS refuses the keystore, and lets a person set up a keystore that builds use', async () => {
    credentials.refused.push('SECRET+KEYSTORE/');
    const { output } = await runMenuAsync(
      keystoreMenu,
      select('Set up a new keystore'),
      ['Do you want to continue?', 'yes'],
      ['Assign a name to your build credentials:', 'Release'],
      ['Generate a new Android Keystore?', 'no'],
      ['Path to the Keystore file.', 'release.jks'],
      ['Keystore password', 'SECRET'],
      ['Key alias', 'release-alias'],
      ['Key password', 'SECRET'],
      select('Go back'),
      select('Exit')
    );
    expect(output.match(/EAS refuses this credential/g)).toHaveLength(1);
    expect(output).not.toContain('Credentials copied to EAS.');
    expect(output).not.toContain('SECRET');

    const { stdout, stderr } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'android', '-e', 'production'],
      { server, appConfig, answers: [] }
    );
    expect(stdout + stderr).toContain('Using Keystore from configuration: Release (default)');
    expect(stdout + stderr).not.toContain('EAS refuses this credential');
  });

  it.each([
    [
      'refuses the keystore',
      () => {
        credentials.refused.push('SECRET+KEYSTORE/');
      },
    ],
    [
      'cannot save the keystore',
      () => {
        server.failOn('CreateAndroidKeystoreMutation');
      },
    ],
  ])(
    'asks before another keystore replaces the classic one when EAS %s, and changes nothing after "no"',
    async (_, breakCopy) => {
      breakCopy();
      const { output } = await runMenuAsync(
        select(
          'credentials.json: Upload/Download credentials between EAS servers and your local json '
        ),
        select('Upload credentials from credentials.json to EAS'),
        ['Do you want to continue?', 'no'],
        select('Go back'),
        select('Exit')
      );

      expect(output).toContain(
        'If you set up a keystore now, EAS CLI does not copy the rest later.'
      );
      expect(credentials.appCredentials['com.example.app'].androidAppBuildCredentialsList).toEqual(
        []
      );
    }
  );

  it('asks the same question, with the default "no", when EAS cannot save the FCM key of an app without a classic keystore', async () => {
    setUpServer(createClassicAppCredentials({ androidAppBuildCredentialsList: [] }));
    server.failOn('CreateAndroidFcmMutation');
    await runMenuAsync(
      keystoreMenu,
      select('Set up a new keystore'),
      ['Do you want to continue?', 'default'],
      select('Go back'),
      select('Exit')
    );
    expect(credentials.appCredentials).toEqual({});
  });

  it('opens after an error of EAS, and finishes the copy before the next action', async () => {
    server.failOn('CreateAndroidFcmMutation', { times: 1 });
    const { output } = await runMenuAsync(
      keystoreMenu,
      select('Change default keystore'),
      ['Select build credentials', 'Cancel'],
      select('Go back'),
      select('Exit')
    );

    expect(output.match(/EAS server error/g)).toHaveLength(1);
    expect(credentials.appCredentials['com.example.app']).toMatchObject({
      androidFcm: { credential: 'SECRET-FCM-API-KEY' },
      androidAppBuildCredentialsList: [{ androidKeystore: { keyAlias: 'Classic-alias' } }],
    });
  });

  it('does not start an action that would end the copy while EAS cannot save the FCM key', async () => {
    server.failOn('CreateAndroidFcmMutation');
    const { output } = await runMenuAsync(
      fcmMenu,
      select('Upload an FCM API Key'),
      select('Go back'),
      select('Exit')
    );
    expect(output).toContain('The action did not start');
    expect(credentials.appCredentials).toEqual({});
  });

  it('finishes the copy before the next action when EAS saved the app record but its response was lost', async () => {
    // The upload of an FCM key empties the cache of the client, so the app has only a keystore.
    setUpServer(createClassicAppCredentials({ androidFcm: null }));
    const { CreateAndroidAppCredentialsMutation } = credentials.operations;
    credentials.operations.CreateAndroidAppCredentialsMutation = variables => {
      CreateAndroidAppCredentialsMutation(variables);
      throw new GraphQLError('The response was lost');
    };
    server = new FakeEasServer(credentials);
    await runMenuAsync(
      keystoreMenu,
      select('Change default keystore'),
      ['Select build credentials', 'Cancel'],
      select('Go back'),
      select('Exit')
    );

    expect(
      credentials.appCredentials['com.example.app'].androidAppBuildCredentialsList
    ).toMatchObject([{ androidKeystore: { keyAlias: 'Classic-alias' } }]);
  });

  it('does not copy the keystore again after a person deleted it', async () => {
    await runMenuAsync(
      keystoreMenu,
      select('Delete your keystore'),
      ['Permanently delete the Android Keystore?', 'yes'],
      select('Go back'),
      select('Exit')
    );
    const { output } = await runMenuAsync(select('Exit'));

    expect(output).not.toContain('Classic credentials detected');
    expect(
      credentials.appCredentials['com.example.app'].androidAppBuildCredentialsList
    ).toMatchObject([{ androidKeystore: null }]);
  });

  it('does not copy the FCM key again after a person deleted it, also without a keystore', async () => {
    setUpServer(createClassicAppCredentials({ androidAppBuildCredentialsList: [] }));
    await runMenuAsync(
      fcmMenu,
      select('Delete your FCM API Key'),
      ['Permanently delete the FCM API Key from Expo servers?', 'yes'],
      select('Go back'),
      select('Exit')
    );
    const { output } = await runMenuAsync(select('Exit'));

    expect(output).not.toContain('Classic credentials detected');
    expect(credentials.appCredentials['com.example.app'].androidFcm).toBeNull();
  });
});
