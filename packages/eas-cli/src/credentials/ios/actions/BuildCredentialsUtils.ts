import nullthrows from 'nullthrows';

import { resolveAppleTeamIfAuthenticatedAsync } from './AppleTeamUtils';
import { EasCommandError } from '../../../commandUtils/errors';
import {
  AppleDistributionCertificateFragment,
  AppleProvisioningProfileFragment,
  AppleTeamFragment,
  IosDistributionType as GraphQLIosDistributionType,
  IosAppBuildCredentialsFragment,
} from '../../../graphql/generated';
import { getOwnerAccountForProjectIdAsync } from '../../../project/projectUtils';
import { selectAsync } from '../../../prompts';
import { CredentialsContext } from '../../context';
import { AppLookupParams } from '../api/graphql/types/AppLookupParams';
import { App, IosAppCredentialsMap, Target } from '../types';

export async function getAllBuildCredentialsAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<IosAppBuildCredentialsFragment[]> {
  const appCredentials = await ctx.ios.getIosAppCredentialsWithBuildCredentialsAsync(
    ctx.graphqlClient,
    app,
    {}
  );
  if (!appCredentials) {
    return [];
  }
  return appCredentials.iosAppBuildCredentialsList;
}

export async function getBuildCredentialsAsync(
  ctx: CredentialsContext,
  app: AppLookupParams,
  iosDistributionType: GraphQLIosDistributionType
): Promise<IosAppBuildCredentialsFragment | null> {
  const appCredentials = await ctx.ios.getIosAppCredentialsWithBuildCredentialsAsync(
    ctx.graphqlClient,
    app,
    {
      iosDistributionType,
    }
  );
  if (!appCredentials || appCredentials.iosAppBuildCredentialsList.length === 0) {
    return null;
  }
  const [buildCredentials] = appCredentials.iosAppBuildCredentialsList;
  return buildCredentials;
}

export async function getProvisioningProfileAsync(
  ctx: CredentialsContext,
  app: AppLookupParams,
  iosDistributionType: GraphQLIosDistributionType
): Promise<AppleProvisioningProfileFragment | null> {
  const buildCredentials = await getBuildCredentialsAsync(ctx, app, iosDistributionType);
  return buildCredentials?.provisioningProfile ?? null;
}

export async function getDistributionCertificateAsync(
  ctx: CredentialsContext,
  app: AppLookupParams,
  iosDistributionType: GraphQLIosDistributionType
): Promise<AppleDistributionCertificateFragment | null> {
  const buildCredentials = await getBuildCredentialsAsync(ctx, app, iosDistributionType);
  return buildCredentials?.distributionCertificate ?? null;
}

export async function assignBuildCredentialsAsync(
  ctx: CredentialsContext,
  app: AppLookupParams,
  iosDistributionType: GraphQLIosDistributionType,
  distCert: AppleDistributionCertificateFragment,
  provisioningProfile: AppleProvisioningProfileFragment,
  appleTeam?: AppleTeamFragment
): Promise<IosAppBuildCredentialsFragment> {
  const resolvedAppleTeam = nullthrows(
    appleTeam ?? (await resolveAppleTeamIfAuthenticatedAsync(ctx, app))
  );
  const appleAppIdentifier = await ctx.ios.createOrGetExistingAppleAppIdentifierAsync(
    ctx.graphqlClient,
    app,
    resolvedAppleTeam
  );
  return await ctx.ios.createOrUpdateIosAppBuildCredentialsAsync(ctx.graphqlClient, app, {
    appleTeam: resolvedAppleTeam,
    appleAppIdentifierId: appleAppIdentifier.id,
    appleDistributionCertificateId: distCert.id,
    appleProvisioningProfileId: provisioningProfile.id,
    iosDistributionType,
  });
}

export async function getAppFromContextAsync(ctx: CredentialsContext): Promise<App> {
  const exp = await ctx.getExpoConfigAsync();
  const projectName = exp.slug;
  const projectId = await ctx.getProjectIdAsync();
  const account = await getOwnerAccountForProjectIdAsync(ctx.graphqlClient, projectId);
  return {
    account,
    projectName,
  };
}

export async function getAppLookupParamsFromContextAsync(
  ctx: CredentialsContext,
  target: Target
): Promise<AppLookupParams> {
  const app = await getAppFromContextAsync(ctx);
  return { ...app, bundleIdentifier: target.bundleIdentifier };
}

/** Asks only in interactive mode, and only if the app has more than one target. */
export async function selectTargetAsync(
  targets: Target[],
  { targetNameFromFlag, nonInteractive }: { targetNameFromFlag?: string; nonInteractive?: boolean }
): Promise<Target> {
  const targetNames = targets.map(({ targetName }) => targetName).join(', ');
  if (targetNameFromFlag !== undefined) {
    const target = targets.find(({ targetName }) => targetName === targetNameFromFlag);
    if (!target) {
      throw new EasCommandError(
        `The app has no target "${targetNameFromFlag}". Available targets: ${targetNames}.`
      );
    }
    return target;
  }
  if (targets.length === 1) {
    return targets[0];
  }
  if (nonInteractive) {
    throw new EasCommandError(
      `--target is required in non-interactive mode if the app has more than one target. Available targets: ${targetNames}.`
    );
  }
  return await selectAsync<Target>(
    'Which target do you want to use?',
    targets.map(target => ({
      title: `${target.targetName} (Bundle Identifier: ${target.bundleIdentifier})`,
      value: target,
    }))
  );
}

/** Returns the credentials of each target by target name. */
export async function getIosAppCredentialsMapAsync(
  ctx: CredentialsContext,
  app: App,
  targets: Target[]
): Promise<IosAppCredentialsMap> {
  const iosAppCredentialsMap: IosAppCredentialsMap = {};
  for (const { targetName, bundleIdentifier } of targets) {
    iosAppCredentialsMap[targetName] = await ctx.ios.getIosAppCredentialsWithCommonFieldsAsync(
      ctx.graphqlClient,
      { ...app, bundleIdentifier }
    );
  }
  return iosAppCredentialsMap;
}
