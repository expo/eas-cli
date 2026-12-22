import { FakeAndroidCredentials } from '../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createGradleProjectFiles,
} from '../../../credentials/__tests__/fixtures-android';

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
});
