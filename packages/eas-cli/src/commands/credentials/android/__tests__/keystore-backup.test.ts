import fs from 'fs-extra';

import { FakeAndroidCredentials } from '../../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../../__tests__/commands/fakeEasServer';
import { runEasAsync } from '../../../../__tests__/commands/runEasAsync';
import {
  createAppCredentials,
  createBuildCredentials,
} from '../../../../credentials/__tests__/fixtures-android';

jest.mock('fs');

const backupFilename = '@jester__testApp.bak.jks';
/** The bytes of the keystore in `createBuildCredentials`, in hex. */
const keystoreBytes = '484091113f8a11849339113f';

const deleteKeystoreAnswers: [string, string][] = [
  ['What do you want to do?', 'Keystore: Manage everything needed to build your project'],
  ['What do you want to do?', 'Delete your keystore'],
  ['Select build credentials', 'Main (Default)'],
  ['Permanently delete the Android Keystore?', 'yes'],
];

const uploadCredentialsJsonAnswers: [string, string][] = [
  [
    'What do you want to do?',
    'credentials.json: Upload/Download credentials between EAS servers and your local json ',
  ],
  ['What do you want to do?', 'Upload credentials from credentials.json to EAS'],
  ['Select build credentials', 'Main (Default)'],
  ['The build configuration Main already has a keystore configured. Overwrite?', 'yes'],
];

const exitAnswers: [string, string][] = [
  ['What do you want to do?', 'Go back'],
  ['What do you want to do?', 'Exit'],
];

const credentialsJsonFiles = {
  'credentials.json': JSON.stringify({
    android: {
      keystore: {
        keystorePath: 'new.jks',
        keystorePassword: 'new-keystore-password',
        keyAlias: 'new-alias',
        keyPassword: 'new-key-password',
      },
    },
  }),
  'new.jks': 'new keystore',
};

describe('the backup of a keystore in the Android credentials menu', () => {
  const main = createBuildCredentials('Main', { isDefault: true });
  // The fixture has the same keystore ID in all build credentials. EAS does not.
  main.androidKeystore!.id = 'main-keystore-id';
  const uploadKey = createBuildCredentials('Upload Key');
  let credentials: FakeAndroidCredentials;
  let server: FakeEasServer;

  beforeEach(() => {
    credentials = new FakeAndroidCredentials({
      'test.com.app': createAppCredentials({
        androidAppBuildCredentialsList: structuredClone([main, uploadKey]),
      }),
    });
    server = new FakeEasServer(credentials);
  });

  function getBuildCredentialsOnEas(): object[] {
    return credentials.appCredentials['test.com.app'].androidAppBuildCredentialsList;
  }

  function expectBackupOfMain(): void {
    expect(fs.readFileSync(backupFilename, 'hex')).toBe(keystoreBytes);
    expect(fs.statSync(backupFilename).mode & 0o777).toBe(0o600);
  }

  it('is saved before "Delete your keystore", and an older backup stays', async () => {
    const { stdout } = await runEasAsync('credentials:android', [], {
      server,
      files: { [backupFilename]: 'older backup' },
      answers: [...deleteKeystoreAnswers, ...exitAnswers],
    });
    expectBackupOfMain();
    expect(fs.readFileSync('@jester__testApp.bak_OLD_1.jks', 'utf8')).toBe('older backup');
    expect(getBuildCredentialsOnEas()).toEqual([{ ...main, androidKeystore: null }, uploadKey]);
    expect(stdout).toContain('Keystore removed');
  });

  it('is saved before an upload from credentials.json replaces the keystore', async () => {
    const { stdout } = await runEasAsync('credentials:android', [], {
      server,
      files: credentialsJsonFiles,
      answers: [
        ...uploadCredentialsJsonAnswers,
        [
          'The keystore you provided could not be parsed and may be corrupt. Proceed anyway?',
          'yes',
        ],
        ...exitAnswers,
      ],
    });
    expectBackupOfMain();
    expect(getBuildCredentialsOnEas()).toEqual([
      {
        ...main,
        androidKeystore: expect.objectContaining({
          keystore: 'bmV3IGtleXN0b3Jl', // "new keystore"
          keystorePassword: 'new-keystore-password',
          keyAlias: 'new-alias',
          keyPassword: 'new-key-password',
        }),
      },
      uploadKey,
    ]);
    expect(stdout).toContain('Keystore updated');
  });

  it.each([
    ['"Delete your keystore"', deleteKeystoreAnswers],
    ['an upload from credentials.json', uploadCredentialsJsonAnswers],
  ])('stops %s when it fails, and EAS keeps the keystore', async (_, answers) => {
    const { stdout } = await runEasAsync('credentials:android', [], {
      server,
      // The CLI cannot save the backup, because its path is a directory.
      files: { ...credentialsJsonFiles, [`${backupFilename}/README`]: '' },
      answers: [...answers, ...exitAnswers],
    });
    expect(stdout).toContain('EISDIR: illegal operation on a directory');
    expect(stdout).not.toMatch(/Keystore (removed|updated)/);
    expect(getBuildCredentialsOnEas()).toEqual([main, uploadKey]);
  });
});
