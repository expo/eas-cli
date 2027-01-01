import { App, BetaGroup, BetaTester, Session, User, UserRole } from '@expo/apple-utils';

import { isAppleError } from './ensureAppExists';
import { isNonInteractiveByDefault } from '../../../commandUtils/flags';
import Log from '../../../log';
import { ora } from '../../../ora';
import { confirmAsync } from '../../../prompts';

// The name of the internal TestFlight group, this should probably never change.
const AUTO_GROUP_NAME = 'Team (Expo)';

type TestFlightUser = { email: string; firstName: string; lastName: string };
type AddUsersResult = { success: boolean; addedEmails: string[] };

/**
 * Ensure a TestFlight internal group with access to all builds exists for the app and has all admin users invited to it.
 * This allows users to instantly access their builds from TestFlight after it finishes processing.
 */
export async function ensureTestFlightGroupExistsAsync(
  app: App,
  { nonInteractive = false }: { nonInteractive?: boolean } = {}
): Promise<void> {
  const groups = await app.getBetaGroupsAsync({
    query: {
      includes: ['betaTesters'],
    },
  });

  if (groups.length > 0) {
    Log.debug(`Found ${groups.length} TestFlight groups`);
    Log.debug('Skipping creating a new TestFlight group');
    await warnIfOnlyAutoGroupIsEmptyAsync(groups, app);
    return;
  }

  // Load the admins first, so that a failed request does not leave an empty group behind.
  const users = await User.getAsync(app.context);
  const admins = users.filter(user => user.attributes.roles?.includes(UserRole.ADMIN));

  const group = await ensureInternalGroupAsync({
    app,
    groups,
    nonInteractive,
  });

  // CI logs can be public, and `eas submit` is not in non-interactive mode there by default.
  const showEmails = !nonInteractive && !isNonInteractiveByDefault();
  await addAllUsersToInternalGroupAsync(group, admins, app, { showEmails });
}

/**
 * Only warn, because someone may have removed the testers from the group on purpose.
 */
async function warnIfOnlyAutoGroupIsEmptyAsync(groups: BetaGroup[], app: App): Promise<void> {
  const [group] = groups;
  if (
    groups.length !== 1 ||
    group.attributes.name !== AUTO_GROUP_NAME ||
    group.attributes.betaTesters?.length
  ) {
    return;
  }

  // The groups response may leave the testers out, so request them before warning.
  const testers = await getTestersAsync(group);
  if (testers?.length === 0) {
    const groupUrl = await getTestFlightGroupUrlAsync(group, app);
    Log.warn(
      `TestFlight group "${AUTO_GROUP_NAME}" has no testers. You can add them in App Store Connect. ${groupUrl}`
    );
  }
}

async function ensureInternalGroupAsync({
  groups,
  app,
  nonInteractive,
}: {
  groups: BetaGroup[];
  app: App;
  nonInteractive: boolean;
}): Promise<BetaGroup> {
  let betaGroup = groups.find(group => group.attributes.name === AUTO_GROUP_NAME);
  if (!betaGroup) {
    const spinner = ora().start('Creating TestFlight group...');

    try {
      // Apple throw an error if you create the group too quickly after creating the app. We'll retry a few times.
      await pollRetryAsync(
        async () => {
          betaGroup = await app.createBetaGroupAsync({
            name: AUTO_GROUP_NAME,
            isInternalGroup: true,
            // Automatically add latest builds to the group without needing to run the command.
            hasAccessToAllBuilds: true,
          });
        },
        {
          shouldRetry(error) {
            if (isAppleError(error)) {
              spinner.text = `TestFlight still preparing, retrying in 10 seconds...`;

              return error.data.errors.some(
                error => error.code === 'ENTITY_ERROR.RELATIONSHIP.INVALID'
              );
            }
            return false;
          },
        }
      );
      spinner.succeed(`TestFlight group created: ${AUTO_GROUP_NAME}`);
    } catch (error: any) {
      spinner.fail('Failed to create TestFlight group...');

      throw error;
    }
  }
  if (!betaGroup) {
    throw new Error('Failed to create internal TestFlight group');
  }

  // `hasAccessToAllBuilds` is a newer feature that allows the group to automatically have access to all builds. This cannot be patched so we need to recreate the group.
  if (!betaGroup.attributes.hasAccessToAllBuilds) {
    if (nonInteractive) {
      // Deleting a group is destructive, so it needs explicit confirmation.
      Log.warn(
        `TestFlight group "${AUTO_GROUP_NAME}" does not have automatic access to new builds. Re-run in interactive mode to regenerate it, or recreate it in App Store Connect.`
      );
      return betaGroup;
    }
    if (
      await confirmAsync({
        message: 'Regenerate internal TestFlight group to allow automatic access to all builds?',
      })
    ) {
      await BetaGroup.deleteAsync(app.context, { id: betaGroup.id });
      return await ensureInternalGroupAsync({
        app,
        groups: await app.getBetaGroupsAsync({
          query: {
            includes: ['betaTesters'],
          },
        }),
        nonInteractive,
      });
    }
  }

  return betaGroup;
}

async function addAllUsersToInternalGroupAsync(
  group: BetaGroup,
  users: User[],
  app: App,
  { showEmails }: { showEmails: boolean }
): Promise<void> {
  let emails = users
    .map(user => ({
      // The public API, which App Store Connect API keys use, returns the email only as `username`.
      email: user.attributes.email ?? user.attributes.username ?? '',
      firstName: user.attributes.firstName ?? '',
      lastName: user.attributes.lastName ?? '',
    }))
    .filter(user => user.email);

  if (!emails.length) {
    const groupUrl = await getTestFlightGroupUrlAsync(group, app);
    Log.warn(
      `No team admins were found to add to TestFlight group "${group.attributes.name}". You can add testers in App Store Connect. ${groupUrl}`
    );
    return;
  }

  const { betaTesters } = group.attributes;
  const existingEmails = betaTesters?.map(tester => tester.attributes.email).filter(Boolean) ?? [];
  // Filter out existing beta testers.
  if (betaTesters) {
    emails = emails.filter(
      user => !existingEmails.find(existingEmail => existingEmail === user.email)
    );
  }

  // No new users to add to the internal group.
  if (!emails.length) {
    // No need to log which users are here on subsequent runs as devs already know the drill at this point.
    Log.debug(`All current admins are already added to the group: ${group.attributes.name}`);
    return;
  }

  Log.debug(`Adding ${emails.length} users to internal group: ${group.attributes.name}`);
  Log.debug(`Users: ${emails.map(user => user.email).join(', ')}`);

  // The public API does not have the bulk request.
  const { success, addedEmails } = app.context.token
    ? await addUsersOneByOneAsync(group, emails, { showEmails })
    : await addUsersInBulkAsync(group, emails, { showEmails });

  if (!success) {
    const groupUrl = await getTestFlightGroupUrlAsync(group, app);

    Log.error(
      `Unable to add all admins to TestFlight group "${
        group.attributes.name
      }". You can add them manually in App Store Connect. ${groupUrl}`
    );
  } else {
    Log.log(
      showEmails
        ? `TestFlight access enabled for: ${addedEmails.join(', ')}`
        : `TestFlight access enabled for ${addedEmails.length} team ${addedEmails.length === 1 ? 'admin' : 'admins'}`
    );
    // TODO: When we have more TestFlight functionality, we can link to it from here.
  }
}

function logAddUserError(
  group: BetaGroup,
  email: string | null,
  reason: string,
  { showEmails }: { showEmails: boolean }
): void {
  const user = showEmails ? `user ${email}` : 'a user';
  // The reason can come from Apple's response, which may repeat the submitted email.
  const safeReason = showEmails ? reason : reason.replace(/\S+@\S+/g, '<hidden>');
  Log.error(`Error adding ${user} to TestFlight group "${group.attributes.name}": ${safeReason}`);
}

async function addUsersOneByOneAsync(
  group: BetaGroup,
  users: TestFlightUser[],
  { showEmails }: { showEmails: boolean }
): Promise<AddUsersResult> {
  const addedEmails: string[] = [];
  const failures: { email: string; error: Error }[] = [];
  for (const user of users) {
    try {
      await group.createBetaTesterAsync(user);
      addedEmails.push(user.email);
    } catch (error: any) {
      failures.push({ email: user.email, error });
    }
  }

  if (!failures.length) {
    return { success: true, addedEmails };
  }

  // Apple also rejects users who are already in the group, for example when a request is retried.
  const testers = await getTestersAsync(group);
  const groupEmails = new Set(testers?.map(tester => tester.attributes.email?.toLowerCase()));
  let success = true;
  for (const { email, error } of failures) {
    if (groupEmails.has(email.toLowerCase())) {
      addedEmails.push(email);
    } else {
      success = false;
      logAddUserError(group, email, error.message, { showEmails });
    }
  }
  return { success, addedEmails };
}

/** Returns `null` when the request fails, because the testers are only used to improve the output. */
async function getTestersAsync(group: BetaGroup): Promise<BetaTester[] | null> {
  try {
    return await BetaTester.getAsync(group.context, {
      query: { filter: { betaGroups: [group.id] } },
    });
  } catch (error) {
    Log.debug('Failed to get the testers of the TestFlight group', error);
    return null;
  }
}

async function addUsersInBulkAsync(
  group: BetaGroup,
  users: TestFlightUser[],
  { showEmails }: { showEmails: boolean }
): Promise<AddUsersResult> {
  const data = await group.createBulkBetaTesterAssignmentsAsync(users);

  const success = data.attributes.betaTesters.every(tester => {
    if (tester.assignmentResult === 'FAILED') {
      if (tester.errors && Array.isArray(tester.errors) && tester.errors.length) {
        if (
          tester.errors.length === 1 &&
          tester.errors[0].key === 'Halliday.tester.already.exists'
        ) {
          return true;
        }
        for (const error of tester.errors) {
          logAddUserError(group, tester.email, error.key, { showEmails });
        }
      }
      return false;
    }
    if (tester.assignmentResult === 'NOT_QUALIFIED_FOR_INTERNAL_GROUP') {
      return false;
    }
    return true;
  });

  const addedEmails = data.attributes.betaTesters.flatMap(tester => tester.email || []);
  return { success, addedEmails };
}

async function getTestFlightGroupUrlAsync(group: BetaGroup, app: App): Promise<string> {
  if (group.context.providerId) {
    try {
      const session = await Session.getSessionForProviderIdAsync(group.context.providerId);

      return `https://appstoreconnect.apple.com/teams/${session.provider.publicProviderId}/apps/${app.id}/testflight/groups/${group.id}`;
    } catch (error) {
      // Avoid crashing if we can't get the session.
      Log.debug('Failed to get session for provider ID', error);
    }
  }
  // There is no session with an App Store Connect API key.
  return `https://appstoreconnect.apple.com/apps/${app.id}/testflight`;
}

async function pollRetryAsync<T>(
  fn: () => Promise<T>,
  {
    shouldRetry,
    retries = 15,
    // 25 seconds was the minium interval I calculated when measuring against 5 second intervals.
    // Switching to 10 seconds to account for days where Apple APIs are faster.
    interval = 10000,
  }: { shouldRetry?: (error: Error) => boolean; retries?: number; interval?: number } = {}
): Promise<T> {
  let lastError: Error | null = null;
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (error: any) {
      if (shouldRetry && !shouldRetry(error)) {
        throw error;
      }
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, interval));
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-throw-literal
  throw lastError;
}
