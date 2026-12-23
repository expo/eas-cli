import { FakeAndroidCredentials } from '../../../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
} from '../../../../../credentials/__tests__/fixtures-android';
import {
  createAppJsonWithAppId,
  testAppJson,
} from '../../../../../credentials/__tests__/fixtures-constants';

jest.mock('fs');

type RunOptions = Parameters<typeof runEasAsync>[2];

/** The IDs of the default build credentials of an app on EAS. */
function getDefaultIds(
  credentials: FakeAndroidCredentials,
  applicationId = 'test.com.app'
): string[] {
  return credentials.appCredentials[applicationId].androidAppBuildCredentialsList
    .filter(({ isDefault }) => isDefault)
    .map(({ id }) => id);
}

describe('eas credentials:android:keystore:set', () => {
  let credentials: FakeAndroidCredentials;
  let server: FakeEasServer;

  beforeEach(() => {
    const uploadKey = createBuildCredentials('Upload Key');
    uploadKey.androidKeystore!.md5CertificateFingerprint = null;
    credentials = new FakeAndroidCredentials({
      'test.com.app': createAppCredentials({
        androidAppBuildCredentialsList: [
          createBuildCredentials('Upload Key 2'),
          createBuildCredentials('Main', { isDefault: true }),
          createBuildCredentials('No Keystore', { androidKeystore: null }),
          uploadKey,
        ],
      }),
    });
    server = new FakeEasServer(credentials);
  });

  it('makes the named build credentials the only default and prints them as JSON, without secrets', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:android:keystore:set',
      ['Upload Key', '--json'],
      { server, answers: [] }
    );

    expect(getDefaultIds(credentials)).toEqual(['Upload Key-id']);
    expect(JSON.parse(stdout)).toEqual({
      projectName: 'testApp',
      applicationIdentifier: 'test.com.app',
      buildCredentials: {
        name: 'Upload Key',
        isDefault: true,
        keystore: {
          type: 'JKS',
          keyAlias: 'Upload Key-alias',
          md5CertificateFingerprint: null,
          sha1CertificateFingerprint: 'test-sha1',
          sha256CertificateFingerprint: 'test-sha256',
          updatedAt: '2024-01-01T00:00:00.000Z',
        },
      },
    });
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(0);
  });

  it('prints the new default as text, without secrets', async () => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:android:keystore:set',
      ['Upload Key', '--non-interactive'],
      { server, answers: [] }
    );

    expect(getDefaultIds(credentials)).toEqual(['Upload Key-id']);
    expect(stdout).toContain('The default build credentials of test.com.app are now "Upload Key"');
    expect(stdout + stderr).not.toContain('SECRET');
    expect(exitCode).toBe(0);
  });

  it('succeeds when the build credentials are already the default', async () => {
    const { stdout, exitCode } = await runEasAsync(
      'credentials:android:keystore:set',
      ['Main', '--json'],
      { server }
    );
    expect(getDefaultIds(credentials)).toEqual(['Main-id']);
    expect(JSON.parse(stdout).buildCredentials).toMatchObject({ name: 'Main', isDefault: true });
    expect(exitCode).toBe(0);
  });

  it('selects the build credentials that have a keystore when 2 have the same name', async () => {
    credentials.appCredentials['test.com.app'].androidAppBuildCredentialsList = [
      createBuildCredentials('Same', { id: 'without-keystore', androidKeystore: null }),
      createBuildCredentials('Same', { id: 'with-keystore' }),
    ];
    await runEasAsync('credentials:android:keystore:set', ['Same', '--json'], { server });
    expect(getDefaultIds(credentials)).toEqual(['with-keystore']);
  });

  it.each<[string, string[], RunOptions['answers']]>([
    ['--profile', ['Upload Key', '--profile', 'preview'], undefined],
    [
      'the answer in a terminal',
      ['Upload Key'],
      [['Which build profile do you want to configure?', 'preview']],
    ],
  ])('changes only the app of the build profile from %s', async (_, argv, answers) => {
    credentials.appCredentials['com.example.preview'] = createAppCredentials({
      androidAppBuildCredentialsList: [
        createBuildCredentials('Preview', { isDefault: true }),
        createBuildCredentials('Upload Key', { id: 'preview-upload-key' }),
      ],
    });
    server.environmentVariables.preview = { APP_ID: 'com.example.preview' };

    const { stdout, exitCode } = await runEasAsync('credentials:android:keystore:set', argv, {
      server,
      build: { production: {}, preview: { environment: 'preview' } },
      appConfig: createAppJsonWithAppId,
      answers,
    });

    expect(getDefaultIds(credentials, 'com.example.preview')).toEqual(['preview-upload-key']);
    expect(getDefaultIds(credentials, 'test.com.app')).toEqual(['Main-id']);
    expect(stdout).toContain(
      'The default build credentials of com.example.preview are now "Upload Key"'
    );
    expect(exitCode).toBe(0);
  });

  it.each<[string, string[], Partial<RunOptions>, string]>([
    [
      'no build credentials have the name',
      ['upload key'],
      {},
      'test.com.app has no build credentials with the name "upload key". Available build credentials: ["Main", "No Keystore", "Upload Key", "Upload Key 2"]',
    ],
    [
      'the app has no build credentials',
      ['Upload Key'],
      { appConfig: () => ({ ...testAppJson, android: { package: 'com.example.empty' } }) },
      'com.example.empty has no build credentials. If this is not the correct app, select another build profile with --profile.',
    ],
    [
      'the build credentials have no keystore',
      ['No Keystore'],
      {},
      'The build credentials "No Keystore" of test.com.app have no keystore. To see the build credentials that have a keystore, run `eas credentials:android --non-interactive --profile PROFILE_NAME`.',
    ],
    [
      '--json in a terminal cannot ask which of 2 build profiles to use',
      ['Upload Key'],
      { build: { production: {}, preview: {} }, answers: [] },
      'The --profile flag is required in non-interactive mode',
    ],
    ['the name is empty', [''], {}, 'The value of "name" must not be empty.'],
    [
      'the name is missing and stdin has text',
      [],
      { stdin: 'Upload Key\n' },
      'Missing 1 required arg:\nname',
    ],
  ])('fails and changes nothing when %s', async (_, argv, options, message) => {
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:android:keystore:set',
      [...argv, '--json'],
      { server, ...options }
    );
    expect(stderr).toContain(message);
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
    expect(getDefaultIds(credentials)).toEqual(['Main-id']);
  });

  it('fails and prints no result when EAS rejects the change', async () => {
    server.failOn('SetDefaultAndroidAppBuildCredentialsMutation');
    const { stdout, stderr, exitCode } = await runEasAsync(
      'credentials:android:keystore:set',
      ['Upload Key', '--non-interactive'],
      { server }
    );
    expect(stderr).toContain('EAS server error');
    expect(stdout).not.toContain('are now');
    expect(exitCode).toBe(1);
  });

  it.each([
    ['makes the selected build credentials the only default', 'Upload Key', ['Upload Key-id']],
    ['changes nothing after "Cancel"', 'Cancel', ['Main-id']],
  ])('%s in the menu', async (_, answer, defaultIds) => {
    const { exitCode } = await runEasAsync('credentials:android', [], {
      server,
      answers: [
        ['What do you want to do?', 'Keystore: Manage everything needed to build your project'],
        ['What do you want to do?', 'Change default keystore'],
        ['Select build credentials', answer],
        ['What do you want to do?', 'Go back'],
        ['What do you want to do?', 'Exit'],
      ],
    });
    expect(getDefaultIds(credentials)).toEqual(defaultIds);
    expect(exitCode).toBe(0);
  });
});
