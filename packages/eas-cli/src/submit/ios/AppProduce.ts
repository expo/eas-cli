import { RequestContext, Session, User } from '@expo/apple-utils';
import { Platform } from '@expo/eas-build-job';
import { EasJsonAccessor, EasJsonUtils } from '@expo/eas-json';

import { sanitizeLanguage } from './utils/language';
import { getRequestContext } from '../../credentials/ios/appstore/authenticate';
import { ApplePlatform } from '../../credentials/ios/appstore/constants';
import {
  ensureAppExistsAsync,
  ensureBundleIdExistsWithNameAsync,
} from '../../credentials/ios/appstore/ensureAppExists';
import { ensureTestFlightGroupExistsAsync } from '../../credentials/ios/appstore/ensureTestFlightGroup';
import Log from '../../log';
import { getBundleIdentifierAsync } from '../../project/ios/bundleIdentifier';
import { resolveApplePlatformForProjectAsync } from '../../project/ios/target';
import { promptAsync } from '../../prompts';
import { ArchiveSourceType, ResolvedArchiveSource } from '../ArchiveSource';
import { SubmissionContext } from '../context';

interface CreateAppOptions {
  appleId?: string;
  appName: string;
  bundleIdentifier: string;
  appleTeamId?: string;
  language?: string;
  companyName?: string;
  sku?: string;
}

type AppStoreResult = {
  ascAppIdentifier: string;
};

export async function ensureAppStoreConnectAppExistsAsync(
  ctx: SubmissionContext<Platform.IOS>,
  archive?: ResolvedArchiveSource
): Promise<AppStoreResult> {
  const { exp } = ctx;
  const { appName, language } = ctx.profile;
  const options = {
    ...ctx.profile,
    bundleIdentifier:
      ctx.applicationIdentifierOverride ??
      ctx.profile.bundleIdentifier ??
      (await getBundleIdentifierAsync(ctx.projectDir, exp, ctx.vcsClient)),
    appName: appName ?? exp.name ?? (await promptForAppNameAsync()),
    language: sanitizeLanguage(language),
  };
  return await createAppStoreConnectAppAsync(ctx, options, archive);
}

async function isProvisioningAvailableAsync(requestCtx: RequestContext): Promise<boolean> {
  const session = Session.getAnySessionInfo();
  // TODO: Investigate if username and email can be different
  const username = session?.user.emailAddress;
  const [user] = await User.getAsync(requestCtx, { query: { filter: { username } } });
  return user.attributes.provisioningAllowed;
}

async function createAppStoreConnectAppAsync(
  ctx: SubmissionContext<Platform.IOS>,
  options: CreateAppOptions,
  archive?: ResolvedArchiveSource
): Promise<AppStoreResult> {
  const {
    appleId,
    appleTeamId,
    bundleIdentifier: bundleId,
    appName,
    language,
    companyName,
    sku,
  } = options;

  const userAuthCtx = await ctx.credentialsCtx.appStore.ensureUserAuthenticatedAsync({
    appleId,
    teamId: appleTeamId,
  });
  const requestCtx = getRequestContext(userAuthCtx);

  Log.addNewLineIfNone();

  if (await isProvisioningAvailableAsync(requestCtx)) {
    await ensureBundleIdExistsWithNameAsync(userAuthCtx, {
      name: appName,
      bundleIdentifier: bundleId,
    });
  } else {
    Log.warn(
      `Provisioning is not available for Apple User: ${userAuthCtx.appleId}, skipping bundle identifier check.`
    );
  }

  const applePlatform = await resolveApplePlatformForSubmissionAsync(ctx, archive);

  const app = await ensureAppExistsAsync(userAuthCtx, {
    name: appName,
    language,
    companyName,
    bundleIdentifier: bundleId,
    sku,
    platforms: [applePlatform],
  });

  if (ctx.autoTestFlightSetup) {
    try {
      await ensureTestFlightGroupExistsAsync(app, { nonInteractive: ctx.nonInteractive });
    } catch (error: any) {
      // This process is not critical to the app submission so we shouldn't let it fail the entire process.
      Log.error(
        'Failed to create an internal TestFlight group. This can be done manually in the App Store Connect website.'
      );
      Log.error(error);
    }
  }

  return {
    ascAppIdentifier: app.id,
  };
}

async function resolveApplePlatformForSubmissionAsync(
  ctx: SubmissionContext<Platform.IOS>,
  archive?: ResolvedArchiveSource
): Promise<ApplePlatform> {
  if (ctx.applePlatform) {
    return ctx.applePlatform;
  }

  let buildProfileEnv: Record<string, string> | undefined;
  let buildProfileScheme: string | undefined;
  let buildProfileConfiguration: string | undefined;

  if (archive?.sourceType === ArchiveSourceType.build && archive.build.buildProfile) {
    try {
      const buildProfile = await EasJsonUtils.getBuildProfileAsync(
        EasJsonAccessor.fromProjectPath(ctx.projectDir),
        Platform.IOS,
        archive.build.buildProfile
      );
      buildProfileEnv = buildProfile.env;
      buildProfileScheme = buildProfile.scheme;
      buildProfileConfiguration = buildProfile.buildConfiguration;
    } catch (err) {
      Log.debug(
        `Failed to load build profile "${archive.build.buildProfile}" for Apple platform detection: ${err}`
      );
    }
  }

  return await resolveApplePlatformForProjectAsync({
    projectDir: ctx.projectDir,
    exp: ctx.exp,
    env: buildProfileEnv,
    scheme: buildProfileScheme,
    buildConfiguration: buildProfileConfiguration,
    vcsClient: ctx.vcsClient,
  });
}

async function promptForAppNameAsync(): Promise<string> {
  const { appName } = await promptAsync({
    type: 'text',
    name: 'appName',
    message: 'What would you like to name your app?',
    validate: (val: string) => val !== '' || 'App name cannot be empty!',
  });
  return appName;
}
