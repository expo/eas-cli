import { FakeAndroidCredentials } from '../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
} from '../../../credentials/__tests__/fixtures-android';
import { testAppJson } from '../../../credentials/__tests__/fixtures-constants';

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
