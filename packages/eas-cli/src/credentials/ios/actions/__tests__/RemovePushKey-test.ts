import { confirmAsync } from '../../../../prompts';
import { getAppstoreMock, testAuthCtx } from '../../../__tests__/fixtures-appstore';
import { createCtxMock } from '../../../__tests__/fixtures-context';
import { testPushKey } from '../../../__tests__/fixtures-ios';
import { RemovePushKey } from '../RemovePushKey';

jest.mock('../../../../prompts');
jest.mocked(confirmAsync).mockImplementation(async () => true);

describe(RemovePushKey, () => {
  beforeEach(() => {
    jest.mocked(confirmAsync).mockClear();
  });

  it('deletes the push key on Expo and Apple servers in Interactive Mode', async () => {
    const ctx = createCtxMock({ nonInteractive: false });
    const removePushKeyAction = new RemovePushKey([testPushKey]);
    await removePushKeyAction.runAsync(ctx);

    // expect push key to be deleted on expo servers
    expect(jest.mocked(ctx.ios.deletePushKeyAsync).mock.calls.length).toBe(1);
    // expect push key to be revoked on apple portal
    expect(jest.mocked(ctx.appStore.revokePushKeyAsync).mock.calls.length).toBe(1);
  });
  it('deletes the push key only on Expo servers in Non-Interactive Mode', async () => {
    const ctx = createCtxMock({ nonInteractive: true });
    await new RemovePushKey([testPushKey]).runAsync(ctx);

    expect(ctx.ios.deletePushKeyAsync).toHaveBeenCalledTimes(1);
    expect(ctx.appStore.revokePushKeyAsync).not.toHaveBeenCalled();
    expect(confirmAsync).not.toHaveBeenCalled();
  });
  it('revokes the push key without asking if revoke is set', async () => {
    const ctx = createCtxMock({
      nonInteractive: false,
      appStore: {
        ...getAppstoreMock(),
        listPushKeysAsync: jest.fn(() => [{ id: testPushKey.keyIdentifier }]),
      },
    });
    await new RemovePushKey([testPushKey]).runAsync(ctx, { revoke: true });

    expect(ctx.ios.deletePushKeyAsync).toHaveBeenCalledTimes(1);
    expect(ctx.appStore.revokePushKeyAsync).toHaveBeenCalledWith([testPushKey.keyIdentifier]);
    expect(confirmAsync).not.toHaveBeenCalled();
  });
  it('does not delete the push key if revoke is set and Apple does not list the key', async () => {
    const ctx = createCtxMock({
      nonInteractive: false,
      appStore: {
        ...getAppstoreMock(),
        authCtx: testAuthCtx,
        listPushKeysAsync: jest.fn(() => [{ id: 'OTHERKEY' }]),
      },
    });

    await expect(new RemovePushKey([testPushKey]).runAsync(ctx, { revoke: true })).rejects.toThrow(
      'Apple does not list the push key test-key-identifier for the team of your login (test-apple-team-identifier).'
    );
    expect(ctx.ios.deletePushKeyAsync).not.toHaveBeenCalled();
    expect(ctx.appStore.revokePushKeyAsync).not.toHaveBeenCalled();
  });
});
