import { CredentialsSource } from '@expo/eas-json';
import { vol } from 'memfs';

import { getMockViewerUserPermission } from '../../../__tests__/viewerUserPermission';
import { IosAppBuildCredentialsFragment, Role } from '../../../graphql/generated';
import { AppQuery } from '../../../graphql/queries/AppQuery';
import Log from '../../../log';
import { findApplicationTarget } from '../../../project/ios/target';
import { selectAsync } from '../../../prompts';
import { getAppstoreMock } from '../../__tests__/fixtures-appstore';
import { testProvisioningProfileBase64 } from '../../__tests__/fixtures-base64-data';
import { testAppQueryByIdResponse } from '../../__tests__/fixtures-constants';
import { createCtxMock } from '../../__tests__/fixtures-context';
import {
  getNewIosApiMock,
  testCommonIosAppCredentialsFragment,
  testPushKey,
  testTarget,
  testTargets,
} from '../../__tests__/fixtures-ios';
import IosCredentialsProvider from '../IosCredentialsProvider';
import {
  getAppFromContextAsync,
  getAppLookupParamsFromContextAsync,
} from '../actions/BuildCredentialsUtils';
import { SetUpBuildCredentials } from '../actions/SetUpBuildCredentials';
import { SetUpPushKey } from '../actions/SetUpPushKey';

jest.mock('fs');
jest.mock('../validators/validateProvisioningProfile', () => ({
  validateProvisioningProfileAsync: async (
    _ctx: any,
    _target: any,
    _app: any,
    buildCredentials: Partial<IosAppBuildCredentialsFragment> | null
  ): Promise<boolean> => {
    return !!(buildCredentials?.distributionCertificate && buildCredentials.provisioningProfile);
  },
}));
jest.mock('../../../project/ios/bundleIdentifier');
jest.mock('../../../graphql/queries/AppQuery');
jest.mock('../../../prompts');

beforeEach(() => {
  vol.reset();
});

describe(IosCredentialsProvider, () => {
  beforeEach(() => {
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
  });
  describe('#getCredentialsAsync', () => {
    describe('remote credentials', () => {
      it('throws an error if credentials do not exist', async () => {
        const ctx = createCtxMock({
          nonInteractive: true,
          appStore: getAppstoreMock(),
          projectDir: '/app',
          ios: {
            ...getNewIosApiMock(),
            getIosAppCredentialsWithBuildCredentialsAsync: jest.fn(() => null),
          },
        });
        const appLookupParams = await getAppLookupParamsFromContextAsync(
          ctx,
          findApplicationTarget(testTargets)
        );
        const provider = new IosCredentialsProvider(ctx, {
          app: {
            account: {
              id: `id-${appLookupParams.account.name}`,
              name: appLookupParams.account.name,
              viewerUserPermission2: getMockViewerUserPermission(Role.Owner),
            },
            projectName: appLookupParams.projectName,
          },
          targets: [
            {
              targetName: 'testapp',
              bundleIdentifier: appLookupParams.bundleIdentifier,
              entitlements: {},
            },
          ],
          distribution: 'store',
        });
        await expect(provider.getCredentialsAsync(CredentialsSource.REMOTE)).rejects.toThrowError(
          /Credentials are not set up/
        );
      });

      it('returns credentials if they exist', async () => {
        const ctx = createCtxMock({
          nonInteractive: true,
          appStore: getAppstoreMock(),
          projectDir: '/app',
          ios: {
            ...getNewIosApiMock(),
            getIosAppCredentialsWithBuildCredentialsAsync: jest.fn(
              () => testCommonIosAppCredentialsFragment
            ),
            getDistributionCertificateForAppAsync: jest.fn(
              () =>
                testCommonIosAppCredentialsFragment.iosAppBuildCredentialsList[0]
                  .distributionCertificate
            ),
          },
        });
        const appLookupParams = await getAppLookupParamsFromContextAsync(
          ctx,
          findApplicationTarget(testTargets)
        );
        const provider = new IosCredentialsProvider(ctx, {
          app: {
            account: {
              id: `id-${appLookupParams.account.name}`,
              name: appLookupParams.account.name,
              viewerUserPermission2: getMockViewerUserPermission(Role.Owner),
            },
            projectName: appLookupParams.projectName,
          },
          targets: [
            {
              targetName: 'testapp',
              bundleIdentifier: appLookupParams.bundleIdentifier,
              entitlements: {},
            },
          ],
          distribution: 'store',
        });

        const buildCredentials = testCommonIosAppCredentialsFragment.iosAppBuildCredentialsList[0];
        await expect(provider.getCredentialsAsync(CredentialsSource.REMOTE)).resolves.toMatchObject(
          {
            testapp: {
              distributionCertificate: {
                certificateP12: buildCredentials.distributionCertificate?.certificateP12,
                certificatePassword: buildCredentials.distributionCertificate?.certificatePassword,
              },
              provisioningProfile: buildCredentials.provisioningProfile?.provisioningProfile,
            },
          }
        );
        // Non-interactive builds skip the push key
        expect(ctx.ios.getPushKeyForAppAsync).not.toHaveBeenCalled();
      });
    });

    describe('push key', () => {
      const buildTeamId = 'QL76XYH73P'; // The team in testProvisioningProfileBase64

      beforeEach(() => {
        jest.spyOn(Log, 'warn');
        jest.spyOn(Log, 'succeed');
        jest.spyOn(SetUpBuildCredentials.prototype, 'runAsync').mockResolvedValue({
          [testTarget.targetName]: {
            provisioningProfile: testProvisioningProfileBase64,
            distributionCertificate: { certificateP12: '', certificatePassword: '' },
          },
        });
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('warns if the push key belongs to a different Apple team than the build', async () => {
        const appleTeam = {
          ...testPushKey.appleTeam,
          appleTeamName: 'Old Company (Company/Organization)',
        };
        await getCredentialsAsync({
          ios: { getPushKeyForAppAsync: () => ({ ...testPushKey, appleTeam }) },
        });

        expectTeamWarning('test-apple-team-identifier (Old Company)');
      });

      it('warns if the push key set up during the build belongs to a different Apple team', async () => {
        // Answer "Yes" to setting up push notifications
        jest
          .mocked(selectAsync)
          .mockImplementationOnce(async (_message, choices) => choices[0].value);
        jest
          .spyOn(SetUpPushKey.prototype, 'runAsync')
          .mockResolvedValue(testCommonIosAppCredentialsFragment);

        await getCredentialsAsync({
          easJsonCliConfig: { promptToConfigurePushNotifications: true },
        });

        expectTeamWarning('test-apple-team-identifier');
      });

      it.each([
        ['belongs to the Apple team of the build', { id: 'id', appleTeamIdentifier: buildTeamId }],
        ['has no Apple team', null],
      ])('reports that push notifications are set up if the push key %s', async (_, appleTeam) => {
        await getCredentialsAsync({
          ios: { getPushKeyForAppAsync: () => ({ ...testPushKey, appleTeam }) },
        });

        expect(Log.warn).not.toHaveBeenCalled();
        expect(Log.succeed).toHaveBeenCalledWith('Push Notifications are set up');
      });

      async function getCredentialsAsync(ctxOverride: Record<string, any>): Promise<void> {
        const ctx = createCtxMock(ctxOverride);
        const provider = new IosCredentialsProvider(ctx, {
          app: await getAppFromContextAsync(ctx),
          targets: testTargets,
          distribution: 'store',
        });
        await provider.getCredentialsAsync(CredentialsSource.REMOTE);
      }

      function expectTeamWarning(pushKeyTeam: string): void {
        const warning = jest.mocked(Log.warn).mock.calls.flat().join('\n');
        expect(warning).toMatch(
          new RegExp(`this build's team, ${buildTeamId} .*:\n  Switch to a push key from that team`)
        );
        expect(warning).toContain(`the push key's team, ${pushKeyTeam}:\n  Keep the push key.`);
        expect(Log.succeed).not.toHaveBeenCalled();
      }
    });
  });
});
