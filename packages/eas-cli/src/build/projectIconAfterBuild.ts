import { ExpoConfig } from '@expo/config';
import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';

import {
  ExpoGraphqlClient,
  createGraphqlClient,
} from '../commandUtils/context/contextUtils/createGraphqlClient';
import { AppMutation } from '../graphql/mutations/AppMutation';
import Log from '../log';
import {
  AppIcon,
  IconComposerUnavailableError,
  findAppIconAsync,
  getAppIconSourceAsync,
  prepareAppIconImageAsync,
} from '../project/appIcon';
import { uploadFileToSignedUrlAsync } from '../uploads';
import { LoggedInAuthenticationInfo } from '../user/SessionManager';
import { getTmpDirectory } from '../utils/paths';
import { Client as VcsClient } from '../vcs/vcs';

/**
 * The icon is not part of the build, so it must not hold the build up. The step returns after this
 * time, and its requests and upload stop, so that the process can exit: the build server waits for
 * `eas build:internal` to exit.
 */
const TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Keep the project's icon on expo.dev the same as the app icon. This runs for every build: after
 * `eas build` starts a cloud build, after `eas build --local`, and in `eas build:internal`, which
 * builds triggered from GitHub and EAS Workflows run on the build server.
 *
 * EAS CLI finds the icon and sends its fingerprint. expo.dev decides whether to set it: the
 * "Automatically update avatar" setting, whether the icon changed, and whether it is a template.
 *
 * Never throws: the icon is not part of the build.
 */
export async function maybeUpdateProjectIconAfterBuildAsync(
  graphqlClient: ExpoGraphqlClient,
  options: UpdateProjectIconOptions
): Promise<void> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const timedOut = new Promise<void>(resolve => {
    signal.addEventListener(
      'abort',
      () => {
        Log.debug('Stopped updating the project icon on expo.dev: it took too long.');
        resolve();
      },
      { once: true }
    );
  });
  await Promise.race([updateProjectIconAsync(graphqlClient, options, signal), timedOut]);
}

interface UpdateProjectIconOptions {
  projectId: string;
  projectDir: string;
  exp: ExpoConfig;
  /** Used to skip icons that builds do not include. */
  vcsClient: VcsClient;
  /** Used for requests that time out. Without it, `graphqlClient` is used. */
  authenticationInfo?: LoggedInAuthenticationInfo;
  /** On a build server, nobody can act on hints, so they are only debug logs. */
  onBuildServer: boolean;
}

async function updateProjectIconAsync(
  graphqlClient: ExpoGraphqlClient,
  { projectId, projectDir, exp, vcsClient, authenticationInfo, onBuildServer }: UpdateProjectIconOptions,
  signal: AbortSignal
): Promise<void> {
  const client = authenticationInfo
    ? createGraphqlClient(authenticationInfo, { requestTimeoutMs: REQUEST_TIMEOUT_MS })
    : graphqlClient;
  const outputDir = path.join(getTmpDirectory(), 'app-icon');
  let preparedImagePath: string | undefined;
  let icon: AppIcon | null = null;
  try {
    icon = await findAppIconAsync(projectDir, exp, { vcsClient, signal });
    if (!icon) {
      return;
    }
    const source = await getAppIconSourceAsync(icon);
    if (!source) {
      Log.debug(`The app icon ${icon.path} has no layer images that expo.dev can accept.`);
      return;
    }
    const { fingerprint, sourceFiles } = source;
    signal.throwIfAborted();
    const result = await AppMutation.requestAppIconSyncAsync(client, {
      appId: projectId,
      fingerprint,
      sourceFiles,
    });
    if (!result.needed || !result.uploadSession) {
      Log.debug(`The project icon on expo.dev was not updated: ${result.skipReason}`);
      return;
    }
    signal.throwIfAborted();
    preparedImagePath = await prepareAppIconImageAsync(icon, { outputDir, signal });
    await uploadFileToSignedUrlAsync(preparedImagePath, result.uploadSession, { signal });
    Log.withTick(
      `Set the project icon on expo.dev from ${describeIcon(icon, formatDisplayPath(projectDir, icon.path))}`
    );
    Log.newLine();
  } catch (error: unknown) {
    if (error instanceof IconComposerUnavailableError && icon && !onBuildServer) {
      Log.log(
        `To use ${formatDisplayPath(projectDir, icon.path)} as the project icon on expo.dev, export it as a 1024 px PNG with Icon Composer on a Mac (Xcode 26 or later), then run ${chalk.bold(
          'eas project:icon:set <png>'
        )}`
      );
      Log.newLine();
    } else {
      // The user did not ask for this, so a failure is not worth a warning.
      Log.debug(
        `Could not update the project icon on expo.dev: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  } finally {
    if (preparedImagePath && preparedImagePath !== icon?.path) {
      await fs.remove(preparedImagePath).catch(() => {});
    }
  }
}

function describeIcon(icon: AppIcon, displayPath: string): string {
  if (icon.adaptiveIcon) {
    return `your Android adaptive icon (${displayPath})`;
  }
  if (icon.iconComposer) {
    return `your Xcode icon (${displayPath})`;
  }
  return displayPath;
}

function formatDisplayPath(projectDir: string, iconPath: string): string {
  const relativePath = path.relative(projectDir, iconPath);
  return relativePath.startsWith('..') || path.isAbsolute(relativePath)
    ? iconPath
    : `./${relativePath}`;
}
