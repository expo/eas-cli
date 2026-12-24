import { EasCommandError } from '../../../commandUtils/errors';
import { AppleTeamFragment } from '../../../graphql/generated';
import { CredentialsContext } from '../../context';
import { AppLookupParams } from '../api/graphql/types/AppLookupParams';

export async function resolveAppleTeamIfAuthenticatedAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<AppleTeamFragment | null> {
  if (!ctx.appStore.authCtx) {
    return null;
  }
  return await ctx.ios.createOrGetExistingAppleTeamAndUpdateNameIfChangedAsync(
    ctx.graphqlClient,
    app.account.id,
    {
      appleTeamIdentifier: ctx.appStore.authCtx.team.id,
      appleTeamName: ctx.appStore.authCtx.team.name,
    }
  );
}

/** Apple cannot create a provisioning profile for a certificate of another team. */
export function assertAppleTeamOfLogin(
  ctx: CredentialsContext,
  appleTeamIdentifier: string | undefined
): void {
  const team = ctx.appStore.authCtx?.team;
  if (team && appleTeamIdentifier !== undefined && team.id !== appleTeamIdentifier) {
    throw new EasCommandError(
      `The distribution certificate belongs to the Apple team ${appleTeamIdentifier}, but you are logged in to the Apple team ${team.id}.`
    );
  }
}
