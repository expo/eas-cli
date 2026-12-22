import spawnAsync from '@expo/spawn-async';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import { IosDistributionType } from '../../../graphql/generated';
import GitClient from '../../../vcs/clients/git';
import { createBuildCredentials } from '../../__tests__/fixtures-android';
import { testAppQueryByIdResponse } from '../../__tests__/fixtures-constants';
import { createCtxMock } from '../../__tests__/fixtures-context';
import {
  getNewIosApiMock,
  testCommonIosAppCredentialsFragment,
} from '../../__tests__/fixtures-ios';
import { CredentialsContext } from '../../context';
import { updateAndroidCredentialsAsync, updateIosCredentialsAsync } from '../update';

// The paths that Git prints depend on the current directory, so these tests use a real repository.
describe('the warning about untracked files', () => {
  const originalDir = process.cwd();
  let projectDir: string;
  let ctx: CredentialsContext;
  let output: jest.SpyInstance;

  beforeEach(async () => {
    projectDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-test-')));
    await spawnAsync('git', ['init'], { cwd: projectDir });
    ctx = Object.assign(
      createCtxMock({
        ios: {
          ...getNewIosApiMock(),
          getIosAppCredentialsWithCommonFieldsAsync: () => testCommonIosAppCredentialsFragment,
        },
      }),
      { projectDir, vcsClient: new GitClient({ requireCommit: false }) }
    );
    output = jest.spyOn(console, 'log').mockClear();
  });

  afterEach(async () => {
    process.chdir(originalDir);
    await fs.remove(projectDir);
  });

  async function goToDirectoryAsync(directory: string): Promise<void> {
    await fs.mkdirp(path.join(projectDir, directory));
    process.chdir(path.join(projectDir, directory));
  }

  it.each(['.', 'src', 'credentials/android'])(
    'names the keystore and credentials.json in the directory %s',
    async directory => {
      await goToDirectoryAsync(directory);
      await updateAndroidCredentialsAsync(ctx, createBuildCredentials('Main'));
      expect(output.mock.calls.join()).toContain(
        'Files credentials/android/keystore.jks, credentials.json are currently untracked'
      );
    }
  );

  it.each(['.', 'src', 'credentials/ios'])(
    'names the iOS files and credentials.json in the directory %s',
    async directory => {
      await goToDirectoryAsync(directory);
      await updateIosCredentialsAsync(
        ctx,
        { account: testAppQueryByIdResponse.ownerAccount, projectName: 'testapp' },
        [{ targetName: 'testapp', bundleIdentifier: 'com.example.app', entitlements: {} }],
        IosDistributionType.AppStore
      );
      expect(output.mock.calls.join()).toContain(
        'Files credentials/ios/dist-cert.p12, credentials/ios/profile.mobileprovision, credentials.json are currently untracked'
      );
    }
  );
});
