import { confirmAsync } from '../../../../prompts';
import { getAppstoreMock, testAuthCtx } from '../../../__tests__/fixtures-appstore';
import { createCtxMock } from '../../../__tests__/fixtures-context';
import { testAscApiKey, testAscApiKeyFragment } from '../../../__tests__/fixtures-ios';
import { RemoveAscApiKey } from '../RemoveAscApiKey';

jest.mock('../../../../prompts');
jest.mocked(confirmAsync).mockImplementation(async () => true);

describe(RemoveAscApiKey, () => {
  beforeEach(() => {
    jest.mocked(confirmAsync).mockClear();
  });

  it('deletes the API key on Expo and Apple servers in Interactive Mode', async () => {
    const ctx = createCtxMock({ nonInteractive: false });
    const removeAscApiKeyAction = new RemoveAscApiKey([testAscApiKeyFragment]);
    await removeAscApiKeyAction.runAsync(ctx);

    // expect API key to be deleted on expo servers
    expect(jest.mocked(ctx.ios.deleteAscApiKeyAsync).mock.calls.length).toBe(1);
    // expect API key to be revoked on apple portal
    expect(jest.mocked(ctx.appStore.revokeAscApiKeyAsync).mock.calls.length).toBe(1);
  });
  it('deletes the API key only on Expo servers in Non-Interactive Mode', async () => {
    const ctx = createCtxMock({ nonInteractive: true });
    await new RemoveAscApiKey([testAscApiKeyFragment]).runAsync(ctx);

    expect(ctx.ios.deleteAscApiKeyAsync).toHaveBeenCalledTimes(1);
    expect(ctx.appStore.revokeAscApiKeyAsync).not.toHaveBeenCalled();
    expect(confirmAsync).not.toHaveBeenCalled();
  });
  it('revokes the API key without a second question if revoke is set', async () => {
    const ctx = createCtxMock({
      nonInteractive: false,
      appStore: {
        ...getAppstoreMock(),
        listAscApiKeysAsync: jest.fn(() => [testAscApiKey]),
      },
    });
    await new RemoveAscApiKey([testAscApiKeyFragment]).runAsync(ctx, { revoke: true });

    expect(ctx.ios.deleteAscApiKeyAsync).toHaveBeenCalledTimes(1);
    expect(ctx.appStore.revokeAscApiKeyAsync).toHaveBeenCalledWith(
      testAscApiKeyFragment.keyIdentifier
    );
    expect(confirmAsync).toHaveBeenCalledTimes(1);
  });
  it('does not delete the API key if revoke is set and the key is revoked on Apple', async () => {
    const ctx = createCtxMock({
      nonInteractive: false,
      appStore: {
        ...getAppstoreMock(),
        authCtx: testAuthCtx,
        listAscApiKeysAsync: jest.fn(() => [{ ...testAscApiKey, isRevoked: true }]),
      },
    });

    await expect(
      new RemoveAscApiKey([testAscApiKeyFragment]).runAsync(ctx, { revoke: true })
    ).rejects.toThrow(
      'Apple does not list the App Store Connect API Key test-keyIdentifier for the team of your login (test-apple-team-identifier).'
    );
    expect(ctx.ios.deleteAscApiKeyAsync).not.toHaveBeenCalled();
    expect(ctx.appStore.revokeAscApiKeyAsync).not.toHaveBeenCalled();
  });
});
