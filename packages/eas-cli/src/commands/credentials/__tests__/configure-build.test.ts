import { FakeAndroidCredentials } from '../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../__tests__/commands/fakeEasServer';
import { FakeIosCredentials } from '../../../__tests__/commands/fakeIosCredentials';
import { runEasAsync } from '../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
  createGradleProjectFiles,
} from '../../../credentials/__tests__/fixtures-android';
import { testAppJson } from '../../../credentials/__tests__/fixtures-constants';
import { testAppJsonWithExtension } from '../../../credentials/__tests__/fixtures-ios';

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
