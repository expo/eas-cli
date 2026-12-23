import fs from 'fs-extra';

import { FakeAndroidCredentials } from '../../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
  createClassicAppCredentials,
  createGradleProjectFiles,
  testGoogleServiceAccountKeyFragment,
} from '../../../../credentials/__tests__/fixtures-android';
import { testAppJson } from '../../../../credentials/__tests__/fixtures-constants';
import { AndroidFcmVersion } from '../../../../graphql/generated';

jest.mock('fs');

function getAppConfig(env: NodeJS.ProcessEnv): object {
  return { ...testAppJson, android: { package: env.APP_ID ?? 'com.example.app' } };
}

describe('eas credentials:android in non-interactive mode', () => {
  describe('for an app with credentials', () => {
    const server = new FakeEasServer(
      new FakeAndroidCredentials({
        'com.example.app': createAppCredentials({
          androidAppBuildCredentialsList: [
            createBuildCredentials('Zeta', { androidKeystore: null }),
            createBuildCredentials('Alpha'),
            createBuildCredentials('Main', { isDefault: true }),
          ],
          googleServiceAccountKeyForFcmV1: {
            ...testGoogleServiceAccountKeyFragment,
            projectIdentifier: 'fcm-project',
            clientEmail: 'fcm@example.com',
            clientIdentifier: 'fcm-client',
            privateKeyIdentifier: 'fcm-key',
          },
        }),
        'com.example.other': createAppCredentials({
          androidAppBuildCredentialsList: [createBuildCredentials('Other')],
        }),
      })
    );

    it('prints the credentials of the app as JSON, without secrets', async () => {
      const { stdout, stderr, exitCode } = await runEasAsync('credentials:android', ['--json'], {
        server,
        appConfig: getAppConfig,
        answers: [],
      });

      const keystore = {
        type: 'JKS',
        md5CertificateFingerprint: 'test-md5',
        sha1CertificateFingerprint: 'test-sha1',
        sha256CertificateFingerprint: 'test-sha256',
        updatedAt: '2024-01-01T00:00:00.000Z',
      };
      expect(JSON.parse(stdout)).toEqual({
        projectName: 'testApp',
        applicationIdentifier: 'com.example.app',
        buildCredentials: [
          { name: 'Main', isDefault: true, keystore: { ...keystore, keyAlias: 'Main-alias' } },
          { name: 'Alpha', isDefault: false, keystore: { ...keystore, keyAlias: 'Alpha-alias' } },
          { name: 'Zeta', isDefault: false, keystore: null },
        ],
        fcmApiKey: {
          version: 'LEGACY',
          firstFourCharacters: 'abcd',
          lastFourCharacters: 'efgh',
          updatedAt: '2024-01-01T00:00:00.000Z',
        },
        googleServiceAccountKeyForFcmV1: {
          projectIdentifier: 'fcm-project',
          clientEmail: 'fcm@example.com',
          clientIdentifier: 'fcm-client',
          privateKeyIdentifier: 'fcm-key',
          updatedAt: '2024-01-01T00:00:00.000Z',
        },
        googleServiceAccountKeyForSubmissions: {
          projectIdentifier: 'sdf.sdf.sdf',
          clientEmail: 'quin@expo.io',
          clientIdentifier: 'test-client-identifier',
          privateKeyIdentifier: 'test-private-key-identifier',
          updatedAt: '2024-01-01T00:00:00.000Z',
        },
      });
      expect(stdout + stderr).not.toContain('SECRET');
      expect(exitCode).toBe(0);
    });

    it('prints the credentials of the app as text, without secrets', async () => {
      const { stdout, stderr, exitCode } = await runEasAsync(
        'credentials:android',
        ['--non-interactive'],
        { server, appConfig: getAppConfig, answers: [] }
      );

      expect(stdout).toContain('com.example.app');
      expect(stdout).toContain('abcd...efgh');
      expect(stdout).toContain('test-private-key-identifier');
      expect(stdout).toMatch(/Main \(Default\)[^]*Main-alias[^]*Alpha[^]*Alpha-alias[^]*Zeta/);
      expect(stdout).not.toContain('Other');
      expect(stdout + stderr).not.toContain('SECRET');
      expect(exitCode).toBe(0);
    });
  });

  it('prints an FCM V1 record as JSON, without secrets', async () => {
    const { stdout, stderr } = await runEasAsync('credentials:android', ['--json'], {
      server: new FakeEasServer(
        new FakeAndroidCredentials({
          'com.example.app': createAppCredentials({
            androidFcm: {
              id: 'fcm-id',
              version: AndroidFcmVersion.V1,
              credential: { private_key: 'SECRET' },
              snippet: {
                projectId: 'example-project',
                keyId: 'example-key',
                serviceAccountEmail: 'fcm@example.com',
                clientId: 'example-client',
              },
              createdAt: '2024-01-01T00:00:00.000Z',
              updatedAt: '2024-01-01T00:00:00.000Z',
            },
          }),
        })
      ),
      appConfig: getAppConfig,
    });

    expect(JSON.parse(stdout).fcmApiKey).toEqual({
      version: 'V1',
      projectIdentifier: 'example-project',
      clientEmail: 'fcm@example.com',
      clientIdentifier: 'example-client',
      privateKeyIdentifier: 'example-key',
      updatedAt: '2024-01-01T00:00:00.000Z',
    });
    expect(stdout + stderr).not.toContain('SECRET');
  });

  describe('for an app that has only classic credentials', () => {
    let credentials: FakeAndroidCredentials;

    beforeEach(() => {
      credentials = new FakeAndroidCredentials({}, createClassicAppCredentials());
    });

    // The menu copies classic credentials to EAS. A command that shows credentials must not do that.
    it('prints empty JSON values and changes nothing on EAS', async () => {
      const { stdout } = await runEasAsync('credentials:android', ['--json'], {
        server: new FakeEasServer(credentials),
        appConfig: getAppConfig,
      });
      expect(JSON.parse(stdout)).toEqual({
        projectName: 'testApp',
        applicationIdentifier: 'com.example.app',
        buildCredentials: [],
        fcmApiKey: null,
        googleServiceAccountKeyForFcmV1: null,
        googleServiceAccountKeyForSubmissions: null,
      });
      expect(credentials.appCredentials).toEqual({});
    });

    it('without flags and without a terminal, prints that it has no credentials and changes nothing on EAS', async () => {
      const { stdout } = await runEasAsync('credentials:android', [], {
        server: new FakeEasServer(credentials),
        appConfig: getAppConfig,
      });
      expect(stdout).toContain('com.example.app');
      expect(stdout).toContain('No credentials set up yet!');
      expect(credentials.appCredentials).toEqual({});
    });
  });

  describe('selection of the app', () => {
    const preview = { env: { APP_ID: 'com.example.preview' } };

    it.each([
      ['the env of the only build profile', ['--json'], { build: { preview } }],
      [
        'the env of the build profile from -e',
        ['--json', '-e', 'preview'],
        { build: { production: {}, preview } },
      ],
      [
        'the Gradle flavor of the build profile',
        ['--json'],
        {
          build: { preview: { android: { gradleCommand: ':app:bundleBetaRelease' } } },
          files: createGradleProjectFiles('beta', 'com.example.preview'),
        },
      ],
    ])('uses %s', async (_, argv, project) => {
      const { stdout } = await runEasAsync('credentials:android', argv, {
        server: new FakeEasServer(new FakeAndroidCredentials()),
        appConfig: getAppConfig,
        ...project,
      });
      expect(JSON.parse(stdout).applicationIdentifier).toBe('com.example.preview');
    });
  });

  describe('with EAS environment variables', () => {
    let server: FakeEasServer;

    beforeEach(() => {
      server = new FakeEasServer(
        new FakeAndroidCredentials({
          'com.example.app': createAppCredentials(),
          'com.example.production': createAppCredentials(),
          'com.example.preview': createAppCredentials({
            androidAppBuildCredentialsList: [createBuildCredentials('Preview')],
          }),
        })
      );
      server.environmentVariables.production = { APP_ID: 'com.example.production' };
      server.environmentVariables.preview = { APP_ID: 'com.example.preview', EAS_KEY: 'SECRET' };
    });

    it.each(['--json', '--non-interactive'])(
      'shows the app that they select for the build profile, and prints their names but not their values (%s)',
      async flag => {
        const { stdout, stderr } = await runEasAsync(
          'credentials:android',
          [flag, '-e', 'preview'],
          {
            server,
            build: {
              production: {},
              preview: { environment: 'preview', env: { PROFILE_KEY: 'SECRET' } },
            },
            appConfig: getAppConfig,
          }
        );
        expect(stdout).toContain('com.example.preview');
        expect(stdout).toContain('Preview-alias');
        expect(stdout + stderr).toMatch(/EAS_KEY[^]*PROFILE_KEY/);
        expect(stdout + stderr).not.toContain('SECRET');
      }
    );

    it('prefers the env of the build profile', async () => {
      const { stdout } = await runEasAsync('credentials:android', ['--json'], {
        server,
        build: { production: { env: { APP_ID: 'com.example.profile' } } },
        appConfig: getAppConfig,
      });
      expect(JSON.parse(stdout).applicationIdentifier).toBe('com.example.profile');
    });

    it('fails when EAS cannot return them', async () => {
      server.failOn('EnvironmentVariablesIncludingSensitiveByAppId');
      const { stdout, stderr, exitCode } = await runEasAsync('credentials:android', ['--json'], {
        server,
        appConfig: getAppConfig,
      });
      expect(stderr).toContain('EAS server error');
      expect(stdout).toBe('');
      expect(exitCode).toBe(1);
    });
  });

  it.each([
    [
      '--profile is missing and eas.json has 2 build profiles',
      [],
      { build: { production: {}, preview: {} } },
      'The --profile flag is required in non-interactive mode when eas.json has more than one build profile. Available profiles: ["production", "preview"]',
    ],
    [
      'the build profile from --profile does not exist',
      ['--profile', 'preview'],
      {},
      'Missing build profile in eas.json: "preview". Available profiles: ["production"]',
    ],
    [
      'eas.json has no build profile',
      [],
      { build: {} },
      'You need at least one build profile declared in eas.json',
    ],
    [
      'the app config has no Android package',
      [],
      { appConfig: () => ({ ...testAppJson, android: undefined }) },
      'Specify "android.package" in app.json and run this command again.',
    ],
    [
      'the CLI cannot read the Gradle project and the application ID in its file is empty',
      [],
      {
        // The CLI cannot read the project, because the flavor in `gradleCommand` does not exist.
        build: { production: { android: { gradleCommand: ':app:bundleBetaRelease' } } },
        files: {
          'android/app/src/main/AndroidManifest.xml': '<manifest />',
          'android/app/build.gradle': 'android { defaultConfig { applicationId "" } }',
        },
      },
      'Could not read applicationId from Android project.',
    ],
    [
      'the project is not linked to an EAS project',
      [],
      { appConfig: () => ({ ...testAppJson, extra: undefined }) },
      'EAS project not configured.',
    ],
  ])('fails when %s', async (_, argv, project, message) => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:android',
      ['--json', ...argv],
      { server: new FakeEasServer(new FakeAndroidCredentials()), ...project }
    );
    expect(stderr).toContain(message);
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
  });

  it('fails when EAS cannot return the credentials', async () => {
    const server = new FakeEasServer(new FakeAndroidCredentials());
    server.failOn('CommonAndroidAppCredentialsWithBuildCredentialsByApplicationIdentifierQuery');
    const { stdout, stderr, exitCode } = await runEasAsync('credentials:android', ['--json'], {
      server,
    });
    expect(stderr).toContain('EAS server error');
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
  });
});

describe('eas credentials:android in a subdirectory of the project', () => {
  it.each<[string, string[], [string, string][] | undefined]>([
    ['the menu', [], [['What do you want to do?', 'Exit']]],
    ['the view', ['--non-interactive'], undefined],
  ])('shows the credentials of the Gradle application ID in %s', async (_, argv, answers) => {
    const { stdout, exitCode } = await runEasAsync('credentials:android', argv, {
      server: new FakeEasServer(
        new FakeAndroidCredentials({
          'com.example.app': createAppCredentials(),
          'com.example.beta': createAppCredentials({
            androidAppBuildCredentialsList: [createBuildCredentials('Beta')],
          }),
        })
      ),
      appConfig: getAppConfig,
      build: { production: { android: { gradleCommand: ':app:bundleBetaRelease' } } },
      files: createGradleProjectFiles('beta', 'com.example.beta'),
      directory: 'src',
      answers,
    });
    expect(stdout).toContain('com.example.beta');
    expect(stdout).toContain('Beta-alias');
    expect(exitCode).toBe(0);
  });

  it('saves a keystore in the subdirectory and keeps the older files', async () => {
    const { exitCode } = await runEasAsync('credentials:android', [], {
      server: new FakeEasServer(
        new FakeAndroidCredentials({ 'com.example.app': createAppCredentials() })
      ),
      appConfig: getAppConfig,
      files: {
        '@jester__testApp.jks': 'older file in the project',
        'src/@jester__testApp.jks': 'older file in the subdirectory',
      },
      directory: 'src',
      answers: [
        ['What do you want to do?', 'Keystore: Manage everything needed to build your project'],
        ['What do you want to do?', 'Download existing keystore'],
        ['Do you want to display the sensitive information of the Android Keystore?', 'no'],
        ['What do you want to do?', 'Go back'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(fs.readFileSync('src/@jester__testApp.jks', 'base64')).toBe('SECRET+KEYSTORE/');
    expect(fs.readFileSync('src/@jester__testApp_OLD_1.jks', 'utf8')).toBe(
      'older file in the subdirectory'
    );
    expect(fs.readFileSync('@jester__testApp.jks', 'utf8')).toBe('older file in the project');
    expect(exitCode).toBe(0);
  });

  it('downloads credentials.json and its keystore to the project', async () => {
    const { exitCode } = await runEasAsync('credentials:android', [], {
      server: new FakeEasServer(
        new FakeAndroidCredentials({ 'com.example.app': createAppCredentials() })
      ),
      appConfig: getAppConfig,
      files: { 'credentials/android/keystore.jks': 'older file' },
      directory: 'src',
      answers: [
        [
          'What do you want to do?',
          'credentials.json: Upload/Download credentials between EAS servers and your local json ',
        ],
        ['What do you want to do?', 'Download credentials from EAS to credentials.json'],
        ['What do you want to do?', 'Go back'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(fs.readJsonSync('credentials.json').android.keystore).toMatchObject({
      keystorePath: 'credentials/android/keystore.jks',
      keyAlias: 'Main-alias',
    });
    expect(fs.readFileSync('credentials/android/keystore.jks', 'base64')).toBe('SECRET+KEYSTORE/');
    expect(fs.existsSync('src/credentials')).toBe(false);
    expect(exitCode).toBe(0);
  });
});
