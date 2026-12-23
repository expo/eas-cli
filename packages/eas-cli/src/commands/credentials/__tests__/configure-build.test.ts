import { FakeAndroidCredentials } from '../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../__tests__/commands/fakeEasServer';
import { FakeIosCredentials } from '../../../__tests__/commands/fakeIosCredentials';
import { runEasAsync } from '../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
  createClassicAppCredentials,
  createGradleProjectFiles,
  testLegacyAndroidFcmFragment,
} from '../../../credentials/__tests__/fixtures-android';
import { testAppJson } from '../../../credentials/__tests__/fixtures-constants';
import { testAppJsonWithExtension } from '../../../credentials/__tests__/fixtures-ios';
import { AndroidFcmVersion } from '../../../graphql/generated';

jest.mock('fs');

describe('eas credentials:configure-build', () => {
  it('uses the application ID of the Gradle flavor of the build profile', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'android', '-e', 'production'],
      {
        server: new FakeEasServer(
          new FakeAndroidCredentials({ 'com.example.beta': createAppCredentials() })
        ),
        build: { production: { android: { gradleCommand: ':app:bundleBetaRelease' } } },
        files: createGradleProjectFiles('beta', 'com.example.beta'),
        answers: [],
      }
    );
    expect(stdout + stderr).toContain('Using Keystore from configuration: Main (default)');
    expect(exitCode).toBe(0);
  });

  it('uses the application ID that the EAS environment variables select', async () => {
    const server = new FakeEasServer(
      new FakeAndroidCredentials({
        'com.example.app': createAppCredentials(),
        'com.example.eas': createAppCredentials({
          androidAppBuildCredentialsList: [createBuildCredentials('Eas', { isDefault: true })],
        }),
      })
    );
    server.environmentVariables.production = { APP_ID: 'com.example.eas' };
    const { stdout, stderr } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'android', '-e', 'production'],
      {
        server,
        appConfig: ({ APP_ID = 'com.example.app' }) => ({
          ...testAppJson,
          android: { package: APP_ID },
        }),
        answers: [],
      }
    );
    expect(stdout + stderr).toContain('Using Keystore from configuration: Eas (default)');
  });

  it('changes nothing on EAS when EAS cannot return the environment variables', async () => {
    const credentials = new FakeAndroidCredentials();
    const server = new FakeEasServer(credentials);
    server.failOn('EnvironmentVariablesIncludingSensitiveByAppId');
    const { stderr, exitCode } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'android', '-e', 'production'],
      { server, answers: [] }
    );
    expect(stderr).toContain('EAS server error');
    expect(exitCode).toBe(1);
    expect(credentials.appCredentials).toEqual({});
  });

  it('fails with the reason and the solution when EAS refuses the classic keystore', async () => {
    const credentials = new FakeAndroidCredentials({}, createClassicAppCredentials());
    credentials.refused.push('SECRET+KEYSTORE/');
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'android', '-e', 'production'],
      { server: new FakeEasServer(credentials), answers: [] }
    );
    expect(stdout).toContain('EAS refused the classic keystore of this app');
    expect(stderr).toContain('run "eas credentials:android"');
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(1);
  });

  it.each([
    ['EAS refuses it', AndroidFcmVersion.Legacy, 'SECRET-FCM-API-KEY', true],
    ['it is not a text', AndroidFcmVersion.Legacy, { private_key: 'SECRET' }, true],
    ['its version is V1', AndroidFcmVersion.V1, { private_key: 'SECRET' }, false],
  ])(
    'copies the classic keystore without the FCM key when %s, and says once that the key is not on EAS',
    async (_, version, credential, isSentToEas) => {
      const androidFcm = { ...testLegacyAndroidFcmFragment, version, credential };
      const credentials = new FakeAndroidCredentials(
        {},
        createClassicAppCredentials({ androidFcm })
      );
      credentials.refused.push('SECRET-FCM-API-KEY');
      const server = new FakeEasServer(credentials);
      const argv = ['-p', 'android', '-e', 'production'];
      const first = await runEasAsync('credentials:configure-build', argv, { server });
      const second = await runEasAsync('credentials:configure-build', argv, { server });

      expect(first.stdout).toContain('EAS CLI does not try to copy it again');
      expect(first.stdout.includes('EAS refused the classic FCM API Key')).toBe(isSentToEas);
      expect(first.stdout + first.stderr).not.toContain('SECRET');
      expect(first.stdout + first.stderr).not.toContain('Credentials copied to EAS.');
      expect(second.stdout).not.toContain('FCM API Key');
      expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
      expect(Object.values(credentials.appCredentials)).toMatchObject([
        {
          androidFcm: null,
          androidAppBuildCredentialsList: [{ androidKeystore: { keyAlias: 'Classic-alias' } }],
        },
      ]);
    }
  );

  it('starts when the app config needs the env of the build profile', async () => {
    const { exitCode } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'android', '-e', 'production'],
      {
        server: new FakeEasServer(
          new FakeAndroidCredentials({ 'com.example.profile': createAppCredentials() })
        ),
        build: { production: { env: { APP_ID: 'com.example.profile' } } },
        appConfig: ({ APP_ID }) => {
          if (!APP_ID) {
            throw new Error('APP_ID is not set');
          }
          return { ...testAppJson, android: { package: APP_ID } };
        },
        answers: [],
      }
    );
    expect(exitCode).toBe(0);
  });

  it('starts with the iOS app of the EAS environment variables and its extension, and fails when Apple rejects the login', async () => {
    const server = new FakeEasServer(new FakeIosCredentials());
    server.environmentVariables.preview = { APP_ID: 'com.example.eas' };
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'ios', '-e', 'production'],
      {
        server,
        build: { production: { distribution: 'internal' } },
        appConfig: ({ APP_ID }) => ({
          ...testAppJsonWithExtension,
          ios: { bundleIdentifier: APP_ID },
        }),
        answers: [['Do you want to log in to your Apple account?', 'no']],
      }
    );
    expect(stdout).toMatch(/com\.example\.eas\n[^]*test\.com\.app\.notifications\n/);
    expect(stderr).toContain('Apple rejected the login');
    expect(exitCode).toBe(1);
  });
});
