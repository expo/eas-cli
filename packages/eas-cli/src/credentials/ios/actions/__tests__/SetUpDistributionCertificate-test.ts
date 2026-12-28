import {
  AppleDistributionCertificateFragment,
  IosDistributionType,
  Role,
} from '../../../../graphql/generated';
import { confirmAsync } from '../../../../prompts';
import { getMockViewerUserPermission } from '../../../../__tests__/viewerUserPermission';
import { getAppstoreMock, testAuthCtx } from '../../../__tests__/fixtures-appstore';
import { createCtxMock } from '../../../__tests__/fixtures-context';
import {
  getNewIosApiMock,
  testAppleTeamFragment,
  testDistCertFragmentNoDependencies,
} from '../../../__tests__/fixtures-ios';
import { RevokedDistributionCertificateNonInteractiveError } from '../../../errors';
import { AppLookupParams } from '../../api/graphql/types/AppLookupParams';
import { CreateDistributionCertificate } from '../CreateDistributionCertificate';
import { SetUpDistributionCertificate } from '../SetUpDistributionCertificate';

jest.mock('../../../../prompts');
jest.mock('../CreateDistributionCertificate');

const oneYearFromNow = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);

const validCertificate: AppleDistributionCertificateFragment = {
  ...testDistCertFragmentNoDependencies,
  id: 'test-valid-dist-cert-id',
  serialNumber: 'TESTVALIDSERIAL',
  validityNotBefore: oneYearAgo.toISOString(),
  validityNotAfter: oneYearFromNow.toISOString(),
};

const revokedCertificate: AppleDistributionCertificateFragment = {
  ...validCertificate,
  id: 'test-revoked-dist-cert-id',
  serialNumber: 'TESTREVOKEDSERIAL',
  revokedAt: '2026-01-02T03:04:05.000Z',
  revocationReason: 'keyCompromise',
};

const newCertificate: AppleDistributionCertificateFragment = {
  ...validCertificate,
  id: 'test-new-dist-cert-id',
  serialNumber: 'TESTNEWSERIAL',
};

const app: AppLookupParams = {
  account: {
    id: 'test-account-id',
    name: 'test-account',
    viewerUserPermission2: getMockViewerUserPermission(Role.Owner),
  },
  projectName: 'testproject',
  bundleIdentifier: 'com.example.test',
};

function createAction(): SetUpDistributionCertificate {
  return new SetUpDistributionCertificate(app, IosDistributionType.AppStore);
}

function appleCertificateListing(
  ...certificates: AppleDistributionCertificateFragment[]
): { serialNumber: string; expires: number }[] {
  return certificates.map(certificate => ({
    serialNumber: certificate.serialNumber,
    expires: Math.floor(oneYearFromNow.getTime() / 1000),
  }));
}

describe(SetUpDistributionCertificate, () => {
  beforeEach(() => {
    jest.mocked(confirmAsync).mockReset();
    jest.mocked(CreateDistributionCertificate).mockReset();
    jest.mocked(CreateDistributionCertificate).mockImplementation(
      () =>
        ({
          runAsync: jest.fn(async () => newCertificate),
        }) as unknown as CreateDistributionCertificate
    );
  });

  describe('non-interactive mode', () => {
    it('fails with an actionable error when the current certificate is revoked', async () => {
      const ctx = createCtxMock({
        nonInteractive: true,
        ios: {
          ...getNewIosApiMock(),
          getDistributionCertificateForAppAsync: jest.fn(async () => revokedCertificate),
        },
      });

      const promise = createAction().runAsync(ctx);
      await expect(promise).rejects.toThrow(RevokedDistributionCertificateNonInteractiveError);
      await expect(promise).rejects.toThrow(
        'Apple revoked the distribution certificate with serial number TESTREVOKEDSERIAL on 2026-01-02T03:04:05.000Z (reason: keyCompromise).'
      );
      await expect(promise).rejects.toThrow('Run "eas credentials"');
    });

    it('returns the current certificate when it is not revoked', async () => {
      const ctx = createCtxMock({
        nonInteractive: true,
        ios: {
          ...getNewIosApiMock(),
          getDistributionCertificateForAppAsync: jest.fn(async () => validCertificate),
        },
      });

      await expect(createAction().runAsync(ctx)).resolves.toBe(validCertificate);
    });
  });

  describe('interactive mode', () => {
    it('does not keep a revoked certificate when not authenticated with Apple', async () => {
      const ctx = createCtxMock({
        nonInteractive: false,
        appStore: {
          ...getAppstoreMock(),
          authCtx: null,
          listDistributionCertificatesAsync: jest.fn(async () => []),
        },
        ios: {
          ...getNewIosApiMock(),
          getDistributionCertificateForAppAsync: jest.fn(async () => revokedCertificate),
          getDistributionCertificatesForAccountAsync: jest.fn(async () => [revokedCertificate]),
        },
      });

      await expect(createAction().runAsync(ctx)).resolves.toBe(newCertificate);
      expect(CreateDistributionCertificate).toHaveBeenCalledTimes(1);
    });

    it('offers only certificates that are not revoked for reuse', async () => {
      jest.mocked(confirmAsync).mockResolvedValue(true);
      const ctx = createCtxMock({
        nonInteractive: false,
        appStore: {
          ...getAppstoreMock(),
          authCtx: testAuthCtx,
          ensureAuthenticatedAsync: jest.fn(async () => testAuthCtx),
          // Apple's list can lag behind a revocation that Expo already recorded.
          listDistributionCertificatesAsync: jest.fn(async () =>
            appleCertificateListing(revokedCertificate, validCertificate)
          ),
        },
        ios: {
          ...getNewIosApiMock(),
          createOrGetExistingAppleTeamAndUpdateNameIfChangedAsync: jest.fn(
            async () => testAppleTeamFragment
          ),
          getDistributionCertificateForAppAsync: jest.fn(async () => revokedCertificate),
          getDistributionCertificatesForAccountAsync: jest.fn(async () => [
            revokedCertificate,
            validCertificate,
          ]),
        },
      });

      await expect(createAction().runAsync(ctx)).resolves.toBe(validCertificate);
      expect(jest.mocked(confirmAsync).mock.calls[0][0].message).toContain('TESTVALIDSERIAL');
      expect(CreateDistributionCertificate).not.toHaveBeenCalled();
    });

    it('creates a new certificate when every certificate on file is revoked', async () => {
      const ctx = createCtxMock({
        nonInteractive: false,
        appStore: {
          ...getAppstoreMock(),
          authCtx: testAuthCtx,
          ensureAuthenticatedAsync: jest.fn(async () => testAuthCtx),
          listDistributionCertificatesAsync: jest.fn(async () =>
            appleCertificateListing(revokedCertificate)
          ),
        },
        ios: {
          ...getNewIosApiMock(),
          createOrGetExistingAppleTeamAndUpdateNameIfChangedAsync: jest.fn(
            async () => testAppleTeamFragment
          ),
          getDistributionCertificateForAppAsync: jest.fn(async () => revokedCertificate),
          getDistributionCertificatesForAccountAsync: jest.fn(async () => [revokedCertificate]),
        },
      });

      await expect(createAction().runAsync(ctx)).resolves.toBe(newCertificate);
      expect(confirmAsync).not.toHaveBeenCalled();
    });
  });
});
