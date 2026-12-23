import fs from 'fs-extra';

import { FakeAndroidCredentials } from '../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../__tests__/commands/fakeEasServer';
import { FakeIosCredentials } from '../../../__tests__/commands/fakeIosCredentials';
import { runEasAsync } from '../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
} from '../../../credentials/__tests__/fixtures-android';
import { jester, testAppJson } from '../../../credentials/__tests__/fixtures-constants';
import {
  createIosAppCredentials,
  createIosBuildCredentials,
  createXcodeProjectFiles,
  testAppJsonWithExtension,
  testAscApiKeyFragment,
} from '../../../credentials/__tests__/fixtures-ios';
import { AppStoreConnectApiKeyFragment, IosDistributionType } from '../../../graphql/generated';

jest.mock('fs');

describe('Android credentials menu', () => {
  const project = {
    build: { production: {}, preview: { env: { APP_ID: 'com.example.preview' } } },
    appConfig: (env: NodeJS.ProcessEnv) => ({
      ...testAppJson,
      android: { package: env.APP_ID ?? 'com.example.app' },
    }),
  };

  it('is the same for `eas credentials -p android` and `eas credentials:android`', async () => {
    const server = new FakeEasServer(
      new FakeAndroidCredentials({
        'com.example.app': createAppCredentials(),
        'com.example.preview': createAppCredentials({
          androidAppBuildCredentialsList: [createBuildCredentials('Preview')],
        }),
      })
    );
    const answers: [string, string][] = [
      ['Which build profile do you want to configure?', 'preview'],
      ['What do you want to do?', 'Keystore: Manage everything needed to build your project'],
      ['What do you want to do?', 'Go back'],
      ['What do you want to do?', 'Exit'],
    ];
    const first = await runEasAsync('credentials', ['-p', 'android'], {
      ...project,
      server,
      answers,
    });
    const second = await runEasAsync('credentials:android', [], { ...project, server, answers });

    expect(first.stdout).toContain('com.example.preview');
    expect(first.stdout).toContain('Preview-alias');
    expect(first.stdout).not.toContain('com.example.app');
    expect(first.exitCode).toBe(0);
    expect(second).toEqual(first);
  });

  it('does not ask for the build profile with -e', async () => {
    const { stdout } = await runEasAsync('credentials:android', ['-e', 'preview'], {
      ...project,
      server: new FakeEasServer(new FakeAndroidCredentials()),
      answers: [['What do you want to do?', 'Exit']],
    });
    expect(stdout).toContain('com.example.preview');
  });

  it('opens after the platform question of `eas credentials`', async () => {
    const { stdout, exitCode } = await runEasAsync('credentials', [], {
      ...project,
      server: new FakeEasServer(new FakeAndroidCredentials()),
      answers: [
        ['Select platform', 'Android'],
        ['Which build profile do you want to configure?', 'preview'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(stdout).toContain('com.example.preview');
    expect(exitCode).toBe(0);
  });

  it('opens when the app config needs the env of the build profile', async () => {
    const { stdout } = await runEasAsync('credentials', ['-p', 'android'], {
      server: new FakeEasServer(new FakeAndroidCredentials()),
      build: { production: { env: { APP_ID: 'com.example.profile' } } },
      appConfig: ({ APP_ID }) => {
        if (!APP_ID) {
          throw new Error('APP_ID is not set');
        }
        return { ...testAppJson, android: { package: APP_ID } };
      },
      answers: [['What do you want to do?', 'Exit']],
    });
    expect(stdout).toContain('com.example.profile');
  });

  it('copies the classic credentials of an app without EAS credentials', async () => {
    const server = new FakeEasServer(
      new FakeAndroidCredentials(
        {},
        createAppCredentials({
          isLegacy: true,
          androidFcm: null,
          androidAppBuildCredentialsList: [createBuildCredentials('Classic', { isLegacy: true })],
        })
      )
    );
    const menu = await runEasAsync('credentials', ['-p', 'android'], {
      ...project,
      server,
      answers: [
        ['Which build profile do you want to configure?', 'production'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(menu.stdout).toContain('No credentials set up yet!');
    expect(menu.exitCode).toBe(0);

    const { stdout } = await runEasAsync('credentials:android', ['--json', '-e', 'production'], {
      ...project,
      server,
    });
    expect(JSON.parse(stdout).buildCredentials).toEqual([
      expect.objectContaining({
        isDefault: true,
        keystore: expect.objectContaining({ keyAlias: 'Classic-alias' }),
      }),
    ]);
  });
});

describe('iOS credentials menu', () => {
  const project = {
    build: { production: {}, preview: { env: { APP_ID: 'com.example.preview' } } },
    appConfig: (env: NodeJS.ProcessEnv) => ({
      ...testAppJson,
      ios: { bundleIdentifier: env.APP_ID ?? 'com.example.app' },
    }),
  };

  it('is the same for `eas credentials -p ios` and `eas credentials:ios`', async () => {
    const server = new FakeEasServer(
      new FakeIosCredentials({
        'com.example.app': createIosAppCredentials(),
        'com.example.preview': createIosAppCredentials({
          iosAppBuildCredentialsList: [createIosBuildCredentials(IosDistributionType.AdHoc)],
        }),
      })
    );
    const answers: [string, string][] = [
      ['Which build profile do you want to configure?', 'preview'],
      ['Do you want to log in to your Apple account?', 'no'],
      ['What do you want to do?', 'App Store Connect: Manage your API Key'],
      ['What do you want to do?', 'Go back'],
      ['What do you want to do?', 'Exit'],
    ];
    const first = await runEasAsync('credentials', ['-p', 'ios'], { ...project, server, answers });
    const second = await runEasAsync('credentials:ios', [], { ...project, server, answers });

    expect(first.stdout).toContain('com.example.preview');
    expect(first.stdout).toContain('AD_HOC-serial');
    expect(first.stdout).not.toContain('com.example.app');
    expect(first.exitCode).toBe(0);
    expect(second).toEqual(first);
  });

  it('does not ask for the build profile with -e', async () => {
    const { stdout } = await runEasAsync('credentials:ios', ['-e', 'preview'], {
      ...project,
      server: new FakeEasServer(new FakeIosCredentials()),
      answers: [
        ['Do you want to log in to your Apple account?', 'no'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(stdout).toContain('com.example.preview');
  });

  // The app config has another bundle identifier, which the menu shows if it does not find `ios`.
  it.each(['.', 'src'])(
    'asks for the scheme of the Xcode project after the Apple login, in the directory %s',
    async directory => {
      const { stdout, exitCode } = await runEasAsync('credentials', ['-p', 'ios'], {
        server: new FakeEasServer(new FakeIosCredentials()),
        files: createXcodeProjectFiles(),
        directory,
        answers: [
          ['Do you want to log in to your Apple account?', 'no'],
          ['Which scheme would you like to use?', 'Zeta'],
          ['What do you want to do?', 'Exit'],
        ],
      });
      expect(stdout).toContain('com.example.zeta');
      expect(stdout).not.toContain('com.example.alpha');
      expect(exitCode).toBe(0);
    }
  );

  it('runs an action for the selected target', async () => {
    const { stdout } = await runEasAsync('credentials:ios', [], {
      server: new FakeEasServer(
        new FakeIosCredentials({ 'test.com.app.notifications': createIosAppCredentials() })
      ),
      appConfig: () => testAppJsonWithExtension,
      answers: [
        ['Do you want to log in to your Apple account?', 'no'],
        ['What do you want to do?', 'Push Notifications: Manage your Apple Push Notifications Key'],
        ['What do you want to do?', 'Set up your project to use Push Notifications'],
        [
          'Which target do you want to use?',
          'NotificationServiceExtension (Bundle Identifier: test.com.app.notifications)',
        ],
        ['What do you want to do?', 'Go back'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(stdout).toContain('Push Key is already set up for testApp test.com.app.notifications');
  });

  it('downloads credentials.json and its files to the project from a subdirectory', async () => {
    const android = { keystore: { keystorePath: 'release.jks' } };
    const { exitCode } = await runEasAsync('credentials:ios', [], {
      server: new FakeEasServer(
        new FakeIosCredentials({ 'test.com.app': createIosAppCredentials() })
      ),
      files: {
        'credentials.json': JSON.stringify({
          android,
          ios: {
            provisioningProfilePath: 'certs/app.mobileprovision',
            distributionCertificate: { path: 'certs/app.p12', password: 'older' },
          },
        }),
        'certs/app.mobileprovision': 'older file',
        'certs/app.p12': 'older file',
      },
      directory: 'src',
      answers: [
        ['Do you want to log in to your Apple account?', 'no'],
        [
          'What do you want to do?',
          'credentials.json: Upload/Download credentials between EAS servers and your local json ',
        ],
        ['What do you want to do?', 'Download credentials from EAS to credentials.json'],
        ['What do you want to do?', 'Go back'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(fs.readJsonSync('credentials.json')).toEqual({
      android,
      ios: {
        provisioningProfilePath: 'certs/app.mobileprovision',
        distributionCertificate: { path: 'certs/app.p12', password: 'SECRET-CERTIFICATE-PASSWORD' },
      },
    });
    expect(fs.readFileSync('certs/app.mobileprovision', 'base64')).toBe(
      'SECRET+PROVISIONING+PROFILE+'
    );
    expect(fs.readFileSync('certs/app.p12', 'base64')).toBe('SECRET+DISTRIBUTION+CERTIFICATE+');
    expect(fs.existsSync('src')).toBe(false);
    expect(exitCode).toBe(0);
  });

  it('deletes an API key from the account that owns the project', async () => {
    const createKey = (name: string): AppStoreConnectApiKeyFragment => ({
      ...testAscApiKeyFragment,
      id: `${name}-id`,
      keyIdentifier: name,
    });
    const credentials = new FakeIosCredentials(
      {},
      { jester: [createKey('personal-key')], other: [createKey('project-key')] }
    );
    const server = new FakeEasServer(credentials);
    server.app = { ...server.app, ownerAccount: jester.accounts[1] };

    const { stdout } = await runEasAsync('credentials:ios', [], {
      server,
      appConfig: () => ({ ...testAppJson, owner: 'other' }),
      answers: [
        ['Do you want to log in to your Apple account?', 'no'],
        ['What do you want to do?', 'App Store Connect: Manage your API Key'],
        ['What do you want to do?', 'Delete an API Key'],
        ['Select an API Key from the list:', 'Key ID: project-key'],
        [
          'Deleting this API Key may affect your projects that rely on it. Do you want to continue?',
          'yes',
        ],
        ['Do you also want to revoke this API Key on the Apple Developer Portal?', 'no'],
        ['What do you want to do?', 'Go back'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(stdout).toContain('Removed App Store Connect API Key');
    expect(credentials.ascApiKeys).toEqual({ jester: [createKey('personal-key')], other: [] });
  });
});

describe('credentials menu with EAS environment variables', () => {
  const project = {
    build: { production: {}, preview: { distribution: 'internal' as const } },
    appConfig: ({ APP_ID }: NodeJS.ProcessEnv) => ({
      ...testAppJson,
      android: { package: APP_ID },
      ios: { bundleIdentifier: APP_ID },
    }),
  };

  it('shows the app that they select for each platform and build profile, also after "Go back"', async () => {
    const server = new FakeEasServer(new FakeAndroidCredentials(), new FakeIosCredentials());
    server.environmentVariables.production = { APP_ID: 'com.example.production' };
    server.environmentVariables.preview = { APP_ID: 'com.example.preview' };
    const { stdout, exitCode } = await runEasAsync('credentials', [], {
      ...project,
      server,
      answers: [
        ['Select platform', 'Android'],
        ['Which build profile do you want to configure?', 'preview'],
        ['What do you want to do?', 'Go back'],
        ['Select platform', 'iOS'],
        ['Which build profile do you want to configure?', 'production'],
        ['Do you want to log in to your Apple account?', 'no'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(stdout).toMatch(
      /Android Credentials[^]*com\.example\.preview[^]*iOS Credentials[^]*com\.example\.production/
    );
    expect(exitCode).toBe(0);
  });

  it('does not open when EAS cannot return them', async () => {
    const server = new FakeEasServer(new FakeAndroidCredentials());
    server.failOn('EnvironmentVariablesIncludingSensitiveByAppId');
    const { stderr, exitCode } = await runEasAsync('credentials', ['-p', 'android'], {
      ...project,
      server,
      build: { production: {} },
      answers: [],
    });
    expect(stderr).toContain('EAS server error');
    expect(exitCode).toBe(1);
  });
});
