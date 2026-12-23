import spawnAsync from '@expo/spawn-async';
import { CredentialsSource } from '@expo/eas-json';
import fs from 'fs-extra';
import prompts from 'prompts';

import { FakeAndroidCredentials } from '../../../__tests__/commands/fakeAndroidCredentials';
import { FakeEasServer } from '../../../__tests__/commands/fakeEasServer';
import {
  createAppCredentials,
  createBuildCredentials,
  createClassicAppCredentials,
  testLegacyAndroidFcmFragment,
} from '../../__tests__/fixtures-android';
import { jester, testAppJson } from '../../__tests__/fixtures-constants';
import { CredentialsContext } from '../../context';
import AndroidCredentialsProvider from '../AndroidCredentialsProvider';
import { Keystore } from '../credentials';

jest.mock('fs');
jest.mock('@expo/spawn-async');
jest.mock('../../../ora');

const generatedKeystore = Buffer.from('generated keystore').toString('base64');

// `eas build` gets the keystore that signs a build from this class.
async function getKeystoreForBuildAsync(
  server: FakeEasServer,
  { nonInteractive = true, keystoreName }: { nonInteractive?: boolean; keystoreName?: string } = {}
): Promise<Keystore> {
  const provider = new AndroidCredentialsProvider(
    new CredentialsContext({
      projectInfo: { exp: testAppJson, projectId: 'test-project-id' },
      nonInteractive,
      projectDir: '.',
      user: jester,
      graphqlClient: server.graphqlClient as any,
      analytics: { logEvent: () => {} } as any,
      vcsClient: {} as any,
    }),
    {
      app: {
        account: jester.accounts[0],
        projectName: 'testApp',
        androidApplicationIdentifier: 'com.example.app',
      },
      name: keystoreName,
    }
  );
  return (await provider.getCredentialsAsync(CredentialsSource.REMOTE)).keystore;
}

const classicKeystore = {
  keyAlias: 'Classic-alias',
  keystore: 'SECRET+KEYSTORE/',
  keystorePassword: 'SECRET-KEYSTORE-PASSWORD',
  keyPassword: 'SECRET-KEY-PASSWORD',
};
const copiedCredentials = {
  androidFcm: { credential: 'SECRET-FCM-API-KEY', version: 'LEGACY' },
  androidAppBuildCredentialsList: [{ isDefault: true, androidKeystore: classicKeystore }],
};

describe('eas build, for an app with classic credentials', () => {
  let credentials: FakeAndroidCredentials;
  let server: FakeEasServer;

  beforeEach(() => {
    credentials = new FakeAndroidCredentials({}, createClassicAppCredentials());
    server = new FakeEasServer(credentials);
    jest.mocked(prompts).mockClear();
    // Stands for `keytool`, which writes a keystore to the path after `-keystore`.
    jest.mocked(spawnAsync).mockImplementation((async (_command: string, args: string[] = []) => {
      const option = args.indexOf('-keystore');
      if (option >= 0) {
        await fs.writeFile(args[option + 1], generatedKeystore, 'base64');
      }
    }) as any);
  });

  describe.each([
    ['interactive', false],
    ['non-interactive', true],
  ])('in %s mode', (_, nonInteractive) => {
    it('uses the classic keystore and saves it and the FCM key on EAS, without a question', async () => {
      expect(await getKeystoreForBuildAsync(server, { nonInteractive })).toEqual(classicKeystore);
      expect(credentials.appCredentials['com.example.app']).toMatchObject(copiedCredentials);
      expect(prompts).not.toHaveBeenCalled();
    });

    it('fails, names the solution and generates no keystore in each run when EAS refuses the classic keystore', async () => {
      credentials.refused.push('SECRET+KEYSTORE/');

      for (let run = 0; run < 2; run++) {
        await expect(
          getKeystoreForBuildAsync(server, { nonInteractive, keystoreName: 'Release' })
        ).rejects.toThrow(
          /run "eas credentials:android"[^]*"Set up a new keystore"[^]*Name the build credentials "Release"/
        );
      }
      expect(credentials.appCredentials['com.example.app']).toMatchObject({
        androidFcm: { credential: 'SECRET-FCM-API-KEY' },
        androidAppBuildCredentialsList: [],
      });
      expect(prompts).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['the FCM key', 'CreateAndroidFcmMutation'],
    ['the app record', 'CreateAndroidAppCredentialsMutation'],
    ['the keystore', 'CreateAndroidKeystoreMutation'],
    ['the build credentials record', 'CreateAndroidAppBuildCredentialsMutation'],
  ])('finishes the copy in the next run when EAS cannot save %s', async (_, operation) => {
    server.failOn(operation, { times: 1 });
    await expect(getKeystoreForBuildAsync(server)).rejects.toThrow('EAS server error');

    expect(await getKeystoreForBuildAsync(server)).toEqual(classicKeystore);
    expect(credentials.appCredentials['com.example.app']).toMatchObject(copiedCredentials);
  });

  it('copies only the keystore when EAS has an app record, because its FCM key can be deleted', async () => {
    credentials.appCredentials['com.example.app'] = createAppCredentials({
      androidFcm: null,
      androidAppBuildCredentialsList: [],
    });

    expect(await getKeystoreForBuildAsync(server)).toEqual(classicKeystore);
    expect(credentials.appCredentials['com.example.app'].androidFcm).toBeNull();
  });

  it('generates no keystore when EAS cannot read the classic credentials', async () => {
    credentials.appCredentials['com.example.app'] = createAppCredentials({
      androidAppBuildCredentialsList: [],
    });
    server.failOn('CommonAndroidAppCredentialsWithBuildCredentialsByApplicationIdentifierQuery', {
      when: ({ legacyOnly }) => legacyOnly,
    });

    await expect(getKeystoreForBuildAsync(server)).rejects.toThrow('EAS server error');
    expect(credentials.appCredentials['com.example.app'].androidAppBuildCredentialsList).toEqual(
      []
    );
  });

  it('uses the classic keystore when the classic FCM key is empty', async () => {
    const androidFcm = { ...testLegacyAndroidFcmFragment, credential: '' };
    credentials = new FakeAndroidCredentials({}, createClassicAppCredentials({ androidFcm }));

    expect(await getKeystoreForBuildAsync(new FakeEasServer(credentials))).toEqual(classicKeystore);
    expect(credentials.appCredentials['com.example.app'].androidFcm).toBeNull();
  });

  it('makes the classic keystore the default, and generates a keystore for an unknown keystoreName', async () => {
    const keystore = await getKeystoreForBuildAsync(server, { keystoreName: 'Preview' });

    expect(keystore.keystore).toBe(generatedKeystore);
    expect(
      credentials.appCredentials['com.example.app'].androidAppBuildCredentialsList
    ).toMatchObject([
      { isDefault: true, androidKeystore: classicKeystore },
      { isDefault: false, name: 'Preview' },
    ]);
  });

  it('generates a keystore after a person deleted the keystore on EAS', async () => {
    credentials.appCredentials['com.example.app'] = createAppCredentials({
      androidAppBuildCredentialsList: [
        createBuildCredentials('Main', { isDefault: true, androidKeystore: null }),
      ],
    });

    expect((await getKeystoreForBuildAsync(server)).keystore).toBe(generatedKeystore);
  });

  it('uses the default keystore on EAS when the classic keystore was never copied', async () => {
    credentials.appCredentials['com.example.app'] = createAppCredentials();

    expect((await getKeystoreForBuildAsync(server)).keyAlias).toBe('Main-alias');
    expect(
      credentials.appCredentials['com.example.app'].androidAppBuildCredentialsList
    ).toHaveLength(1);
  });
});
