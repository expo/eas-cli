import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../__tests__/commands/utils';
import { testAndroidAppCredentialsFragment } from '../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testPackageName,
  testProjectId,
  testSlug,
} from '../../../../credentials/__tests__/fixtures-constants';
import { AndroidAppCredentialsQuery } from '../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery';
import { AndroidActionType } from '../../../../credentials/manager/Actions';
import { AppQuery } from '../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../log';
import { promptAsync } from '../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';
import CredentialsAndroid from '../index';

jest.mock('fs');
jest.mock('../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery');
jest.mock('../../../../graphql/queries/AppQuery');
jest.mock('../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../log');
jest.mock('../../../../prompts');
jest.mock('../../../../utils/json');

const easJsonWithOneProfile = JSON.stringify({
  build: { release: { env: { VARIANT: 'release' } } },
});
const easJsonWithTwoProfiles = JSON.stringify({
  build: { production: {}, preview: { env: { VARIANT: 'preview' } } },
});

describe(CredentialsAndroid, () => {
  const mockConfig = getMockOclifConfig();
  const getDynamicPrivateProjectConfigAsync = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': easJsonWithOneProfile });
    getDynamicPrivateProjectConfigAsync.mockResolvedValue({
      exp: testAppJson,
      projectId: testProjectId,
    });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync)
      .mockResolvedValue(testAndroidAppCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsAndroid {
    const command = new CredentialsAndroid(argv, mockConfig);
    // @ts-expect-error
    jest.spyOn(command, 'getContextAsync').mockReturnValue({
      loggedIn: { actor: jester, graphqlClient: {} },
      getDynamicPrivateProjectConfigAsync,
      analytics: {},
      vcsClient: {},
    });
    return command;
  }

  it('prints the credentials as JSON without secrets', async () => {
    const { updatedAt } = testAndroidAppCredentialsFragment.androidFcm!;

    await createCommand(['--json']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        projectName: testSlug,
        applicationIdentifier: testPackageName,
        buildCredentials: [
          {
            name: 'legacy',
            isDefault: true,
            keystore: {
              type: 'JKS',
              keyAlias: 'QHdrb3p5cmEvY3JlZGVudGlhbHMtdGVzdA==',
              md5CertificateFingerprint: 'test-md5',
              sha1CertificateFingerprint: 'test-sha1',
              sha256CertificateFingerprint: 'test-sha256',
              updatedAt,
            },
          },
        ],
        fcmApiKey: {
          version: 'LEGACY',
          firstFourCharacters: 'abcd',
          lastFourCharacters: 'efgh',
          updatedAt,
        },
        googleServiceAccountKeyForFcmV1: null,
        googleServiceAccountKeyForSubmissions: {
          projectIdentifier: 'sdf.sdf.sdf',
          clientEmail: 'quin@expo.io',
          clientIdentifier: 'test-client-identifier',
          privateKeyIdentifier: 'test-private-key-identifier',
          updatedAt,
        },
      },
      { preserveNulls: true }
    );
  });

  it('prints the credentials as text in non-interactive mode', async () => {
    await createCommand(['--non-interactive']).runAsync();

    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('test-private-key-identifier'));
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('prints a message if the app has no credentials', async () => {
    jest
      .mocked(AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync)
      .mockResolvedValue(null);

    await createCommand(['--non-interactive']).runAsync();

    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('No credentials set up yet!'));
  });

  it('uses the only build profile if --profile is missing', async () => {
    await createCommand(['--non-interactive']).runAsync();

    expect(getDynamicPrivateProjectConfigAsync).toHaveBeenCalledWith({
      env: { VARIANT: 'release' },
    });
  });

  it('requires --profile in non-interactive mode if eas.json has more than one profile', async () => {
    vol.fromJSON({ 'eas.json': easJsonWithTwoProfiles });

    await expect(createCommand(['--non-interactive']).runAsync()).rejects.toThrow(
      '--profile is required in non-interactive mode if eas.json has more than one build profile. Available profiles: production, preview.'
    );
  });

  it('fails if eas.json does not have the profile from --profile', async () => {
    await expect(
      createCommand(['--profile', 'preview', '--non-interactive']).runAsync()
    ).rejects.toThrow('Missing build profile in eas.json: "preview"');
  });

  it('opens the Android menu with the profile from --profile in a terminal', async () => {
    vol.fromJSON({ 'eas.json': easJsonWithTwoProfiles });
    jest.mocked(promptAsync).mockResolvedValueOnce({ action: AndroidActionType.Exit });

    await createCommand(['--profile', 'preview']).runAsync();

    expect(getDynamicPrivateProjectConfigAsync).toHaveBeenCalledWith({
      env: { VARIANT: 'preview' },
    });
    expect(promptAsync).toHaveBeenCalledTimes(1);
    expect(promptAsync).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'What do you want to do?' })
    );
  });
});
