import { FakeAndroidCredentials } from '../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../__tests__/commands/fakeEasServer';
import { FakeIosCredentials } from '../../../__tests__/commands/fakeIosCredentials';
import { runEasAsync } from '../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createGradleProjectFiles,
} from '../../../credentials/__tests__/fixtures-android';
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

  it('starts with the iOS app and its extension, and fails when Apple rejects the login', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:configure-build',
      ['-p', 'ios', '-e', 'production'],
      {
        server: new FakeEasServer(new FakeIosCredentials()),
        build: { production: { distribution: 'internal' } },
        appConfig: () => testAppJsonWithExtension,
        answers: [['Do you want to log in to your Apple account?', 'no']],
      }
    );
    expect(stdout).toMatch(/test\.com\.app\n[^]*test\.com\.app\.notifications\n/);
    expect(stderr).toContain('Apple rejected the login');
    expect(exitCode).toBe(1);
  });
});
