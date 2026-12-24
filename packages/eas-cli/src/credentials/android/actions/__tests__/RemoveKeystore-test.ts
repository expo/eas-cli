import fs from 'fs-extra';

import { AppQuery } from '../../../../graphql/queries/AppQuery';
import { confirmAsync } from '../../../../prompts';
import { testAndroidBuildCredentialsFragment } from '../../../__tests__/fixtures-android';
import { testAppQueryByIdResponse } from '../../../__tests__/fixtures-constants';
import { createCtxMock } from '../../../__tests__/fixtures-context';
import { getAppLookupParamsFromContextAsync } from '../BuildCredentialsUtils';
import { RemoveKeystore } from '../RemoveKeystore';

jest.mock('fs-extra');
jest.mock('../../../../prompts');
jest.mocked(confirmAsync).mockImplementation(async () => true);
jest.mock('../../../../graphql/queries/AppQuery');

describe(RemoveKeystore, () => {
  beforeEach(() => {
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
  });

  it('removes a keystore', async () => {
    const ctx = createCtxMock({
      nonInteractive: false,
    });
    const appLookupParams = await getAppLookupParamsFromContextAsync(ctx);
    const removeKeystoreAction = new RemoveKeystore(appLookupParams);
    await removeKeystoreAction.runAsync(ctx, testAndroidBuildCredentialsFragment);
    expect(ctx.android.deleteKeystoreAsync).toHaveBeenCalledTimes(1);
  });
  it('deletes nothing if the user does not confirm', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(false);
    const ctx = createCtxMock({ nonInteractive: false });
    const appLookupParams = await getAppLookupParamsFromContextAsync(ctx);

    const backup = await new RemoveKeystore(appLookupParams).runAsync(
      ctx,
      testAndroidBuildCredentialsFragment
    );

    expect(backup).toBeNull();
    expect(ctx.android.deleteKeystoreAsync).not.toHaveBeenCalled();
  });
  it('deletes nothing if the backup cannot be written', async () => {
    jest.mocked(fs.writeJson).mockRejectedValueOnce(new Error('disk full') as never);
    const ctx = createCtxMock({ nonInteractive: true });
    const appLookupParams = await getAppLookupParamsFromContextAsync(ctx);

    await expect(
      new RemoveKeystore(appLookupParams).runAsync(ctx, testAndroidBuildCredentialsFragment)
    ).rejects.toThrow('disk full');
    expect(ctx.android.deleteKeystoreAsync).not.toHaveBeenCalled();
  });
});
