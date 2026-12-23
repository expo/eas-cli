import { FakeAppleAccount } from '../../../../__tests__/commands/fakeAppleAccount';
import { FakeEasServer } from '../../../../__tests__/commands/fakeEasServer';
import { FakeIosCredentials } from '../../../../__tests__/commands/fakeIosCredentials';
import { runEasAsync } from '../../../../__tests__/commands/runEasAsync';
import { testAppJson } from '../../../../credentials/__tests__/fixtures-constants';
import {
  createIosAppCredentials,
  createIosBuildCredentials,
  createXcodeProjectFiles,
  testAppJsonWithExtension,
} from '../../../../credentials/__tests__/fixtures-ios';
import { AppleDeviceClass, IosDistributionType } from '../../../../graphql/generated';

jest.mock('fs');

describe('eas credentials:ios in non-interactive mode', () => {
  describe('for an app and an extension with credentials', () => {
    const adHoc = createIosBuildCredentials(IosDistributionType.AdHoc);
    const server = new FakeEasServer(
      new FakeIosCredentials({
        'test.com.app': createIosAppCredentials({
          appleTeam: {
            id: 'team-id',
            appleTeamIdentifier: 'test-apple-team-identifier',
            appleTeamName: 'Example Team',
          },
          iosAppBuildCredentialsList: [
            createIosBuildCredentials(IosDistributionType.Development, {
              distributionCertificate: null,
              provisioningProfile: null,
            }),
            {
              ...adHoc,
              provisioningProfile: {
                ...adHoc.provisioningProfile!,
                appleDevices: [
                  {
                    id: 'device-id',
                    identifier: 'example-udid',
                    name: 'Example iPhone',
                    deviceClass: AppleDeviceClass.Iphone,
                    createdAt: '2024-01-01T00:00:00.000Z',
                  },
                ],
              },
            },
            createIosBuildCredentials(IosDistributionType.AppStore),
          ],
        }),
        'test.com.app.notifications': createIosAppCredentials({
          appleTeam: null,
          pushKey: null,
          // An individual key has no issuer.
          appStoreConnectApiKeyForSubmissions: {
            id: 'individual-key-id',
            keyIdentifier: 'individual-key',
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          },
          iosAppBuildCredentialsList: [],
        }),
        'com.example.other': createIosAppCredentials(),
      })
    );

    it('prints the credentials of both targets as JSON, without secrets', async () => {
      const { stdout, stderr, exitCode } = await runEasAsync('credentials:ios', ['--json'], {
        server,
        appConfig: () => testAppJsonWithExtension,
        answers: [],
      });

      const appleTeam = {
        appleTeamIdentifier: 'test-apple-team-identifier',
        appleTeamName: null,
      };
      const certificate = {
        validityNotAfter: '2030-01-01T00:00:00.000Z',
        appleTeam,
        updatedAt: '2024-01-01T00:00:00.000Z',
      };
      const profile = {
        status: 'Active',
        expiration: '2030-01-01T00:00:00.000Z',
        appleTeam,
        appleDevices: [],
        updatedAt: '2024-01-01T00:00:00.000Z',
      };
      expect(JSON.parse(stdout)).toEqual({
        projectName: 'testApp',
        targets: [
          {
            targetName: 'testing123',
            bundleIdentifier: 'test.com.app',
            appleTeam: { ...appleTeam, appleTeamName: 'Example Team' },
            buildCredentials: [
              {
                distributionType: 'APP_STORE',
                distributionCertificate: { ...certificate, serialNumber: 'APP_STORE-serial' },
                provisioningProfile: { ...profile, developerPortalIdentifier: 'APP_STORE-profile' },
              },
              {
                distributionType: 'AD_HOC',
                distributionCertificate: { ...certificate, serialNumber: 'AD_HOC-serial' },
                provisioningProfile: {
                  ...profile,
                  developerPortalIdentifier: 'AD_HOC-profile',
                  appleDevices: [
                    {
                      identifier: 'example-udid',
                      name: 'Example iPhone',
                      model: null,
                      deviceClass: 'IPHONE',
                    },
                  ],
                },
              },
              {
                distributionType: 'DEVELOPMENT',
                distributionCertificate: null,
                provisioningProfile: null,
              },
            ],
            pushKey: {
              keyIdentifier: 'test-key-identifier',
              appleTeam,
              updatedAt: '2024-01-01T00:00:00.000Z',
            },
            appStoreConnectApiKeyForSubmissions: {
              keyIdentifier: 'test-keyIdentifier',
              issuerIdentifier: 'test-issuerIdentifier',
              name: 'test-name',
              roles: ['ADMIN'],
              appleTeam,
              updatedAt: '2024-01-01T00:00:00.000Z',
            },
          },
          {
            targetName: 'NotificationServiceExtension',
            bundleIdentifier: 'test.com.app.notifications',
            appleTeam: null,
            buildCredentials: [],
            pushKey: null,
            appStoreConnectApiKeyForSubmissions: {
              keyIdentifier: 'individual-key',
              issuerIdentifier: null,
              name: null,
              roles: null,
              appleTeam: null,
              updatedAt: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      });
      expect(stdout + stderr).not.toContain('SECRET');
      expect(exitCode).toBe(0);
    });

    it('prints the credentials of both targets as text, without secrets', async () => {
      const { stdout, stderr, exitCode } = await runEasAsync(
        'credentials:ios',
        ['--non-interactive'],
        { server, appConfig: () => testAppJsonWithExtension, answers: [] }
      );

      const expectedInOrder = [
        '@jester/testApp',
        'testing123',
        'test.com.app',
        'test-key-identifier',
        'test-keyIdentifier',
        'App Store Configuration',
        'APP_STORE-serial',
        'APP_STORE-profile',
        'Ad Hoc Configuration',
        'AD_HOC-serial',
        'AD_HOC-profile',
        'example-udid',
        'Development Configuration',
        'None assigned yet',
        'NotificationServiceExtension',
        'test.com.app.notifications',
        'individual-key',
      ];
      expect(stdout).toMatch(new RegExp(expectedInOrder.join('[^]*')));
      expect(stdout + stderr).not.toContain('SECRET');
      expect(exitCode).toBe(0);
    });
  });

  it('prints empty JSON values for an app without credentials', async () => {
    const { stdout } = await runEasAsync('credentials:ios', ['--json'], {
      server: new FakeEasServer(new FakeIosCredentials()),
    });
    expect(JSON.parse(stdout)).toEqual({
      projectName: 'testApp',
      targets: [
        {
          targetName: 'testing123',
          bundleIdentifier: 'test.com.app',
          appleTeam: null,
          buildCredentials: [],
          pushKey: null,
          appStoreConnectApiKeyForSubmissions: null,
        },
      ],
    });
  });

  it('says in the text that an app has no credentials', async () => {
    const { stdout } = await runEasAsync('credentials:ios', ['--non-interactive'], {
      server: new FakeEasServer(new FakeIosCredentials()),
    });
    expect(stdout).toContain('test.com.app');
    expect(stdout).toContain('No credentials set up yet!');
  });

  it('does not log in to Apple, also with an Apple ID and an API key in the environment', async () => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      EXPO_APPLE_ID: 'apple@example.com',
      EXPO_APPLE_PASSWORD: 'example-password',
      EXPO_ASC_API_KEY_PATH: 'key.p8',
      EXPO_ASC_KEY_ID: 'example-key',
      EXPO_ASC_ISSUER_ID: 'example-issuer',
    });
    const apple = new FakeAppleAccount();
    const { stdout, exitCode } = await runEasAsync('credentials:ios', ['--non-interactive'], {
      server: new FakeEasServer(
        new FakeIosCredentials({ 'test.com.app': createIosAppCredentials() })
      ),
      apple,
    });
    env.restore();

    expect(apple.logins).toBe(0);
    expect(stdout).toContain('APP_STORE-serial');
    expect(exitCode).toBe(0);
  });

  it('shows all credentials of the app of a simulator build profile', async () => {
    const { stdout } = await runEasAsync('credentials:ios', ['--json', '-e', 'simulator'], {
      server: new FakeEasServer(
        new FakeIosCredentials({ 'com.example.simulator': createIosAppCredentials() })
      ),
      build: {
        production: {},
        simulator: { env: { APP_ID: 'com.example.simulator' }, ios: { simulator: true } },
      },
      appConfig: env => ({ ...testAppJson, ios: { bundleIdentifier: env.APP_ID } }),
    });
    expect(JSON.parse(stdout).targets).toEqual([
      expect.objectContaining({
        bundleIdentifier: 'com.example.simulator',
        buildCredentials: [expect.objectContaining({ distributionType: 'APP_STORE' })],
      }),
    ]);
  });

  it('shows the app that the EAS environment variables select', async () => {
    const server = new FakeEasServer(
      new FakeIosCredentials({ 'com.example.eas': createIosAppCredentials() })
    );
    server.environmentVariables.production = { APP_ID: 'com.example.eas' };
    const { stdout } = await runEasAsync('credentials:ios', ['--json'], {
      server,
      appConfig: env => ({ ...testAppJson, ios: { bundleIdentifier: env.APP_ID } }),
    });
    expect(JSON.parse(stdout).targets).toEqual([
      expect.objectContaining({
        bundleIdentifier: 'com.example.eas',
        buildCredentials: [expect.objectContaining({ distributionType: 'APP_STORE' })],
      }),
    ]);
  });

  it.each(['.', 'src'])(
    'uses the first scheme of an Xcode project with 2 schemes, in the directory %s',
    async directory => {
      const { stdout, stderr } = await runEasAsync('credentials:ios', ['--json'], {
        server: new FakeEasServer(new FakeIosCredentials()),
        files: createXcodeProjectFiles(),
        directory,
      });
      expect(JSON.parse(stdout).targets).toEqual([
        expect.objectContaining({
          targetName: 'testproject',
          bundleIdentifier: 'com.example.alpha',
        }),
      ]);
      expect(stderr).toContain('choosing the Alpha scheme');
    }
  );

  it('fails when the app config has no bundle identifier', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync('credentials:ios', ['--json'], {
      server: new FakeEasServer(new FakeIosCredentials()),
      appConfig: () => ({ ...testAppJson, ios: undefined }),
    });
    expect(stderr).toContain('Specify "ios.bundleIdentifier" in app.json');
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
  });

  it('fails when EAS cannot return the credentials of the extension', async () => {
    const server = new FakeEasServer(
      new FakeIosCredentials({ 'test.com.app.notifications': createIosAppCredentials() })
    );
    server.failOn('CommonIosAppCredentialsWithBuildCredentialsByAppIdentifierIdQuery');
    const { stdout, stderr, exitCode } = await runEasAsync('credentials:ios', ['--json'], {
      server,
      appConfig: () => testAppJsonWithExtension,
    });
    expect(stderr).toContain('EAS server error');
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
  });
});
