import { BuildJob, Metadata, SystemError, sanitizeMetadata } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { BuildFunction, BuildStepInput, BuildStepInputValueTypeName } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { graphql } from 'gql.tada';

import { CustomBuildContext } from '../../customBuildContext';
import { Sentry } from '../../sentry';
import { describeError } from '../../utils/networkErrors';
import { requestGraphqlDataWithRetriesAsync } from '../../utils/retryOnNetworkFailure';
import { hasStep, runsDefaultFlow } from '../utils/appBuild/settings';

const UPDATE_BUILD_METADATA_MUTATION = graphql(`
  mutation UpdateRemoteBuildMetadataMutation($buildId: ID!, $metadata: BuildMetadataInput!) {
    build {
      updateBuildMetadata(buildId: $buildId, metadata: $metadata) {
        id
      }
    }
  }
`);

const GIT_COMMIT_MESSAGE_MAX_LENGTH = 4096;

export type AppMetadata = Pick<
  Metadata,
  'appName' | 'appIdentifier' | 'appVersion' | 'appBuildVersion'
>;

export function createUpdateRemoteBuildMetadataBuildFunction(
  ctx: CustomBuildContext<BuildJob>
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'update_remote_build_metadata',
    name: 'Update the build metadata',
    __metricsId: 'eas/update_remote_build_metadata',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'app_name',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'application_identifier',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'app_version',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'build_number',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    fn: async ({ logger, global }, { inputs }) => {
      const valueOf = (inputId: string): string | undefined =>
        inputs[inputId].value as string | undefined;
      await updateRemoteBuildMetadataAsync(
        ctx,
        {
          appName: valueOf('app_name'),
          appIdentifier: valueOf('application_identifier'),
          appVersion: valueOf('app_version'),
          appBuildVersion: valueOf('build_number'),
        },
        { repositoryDirectory: global.projectTargetDirectory, logger }
      );
    },
  });
}

export async function updateRemoteBuildMetadataAsync(
  ctx: CustomBuildContext<BuildJob>,
  app: AppMetadata,
  { repositoryDirectory, logger }: { repositoryDirectory: string; logger: bunyan }
): Promise<void> {
  const buildId = ctx.env.EAS_BUILD_ID;
  if (!buildId) {
    logger.info('EAS_BUILD_ID not set, skipping.');
    return;
  }
  const metadata = {
    appName: app.appName || undefined,
    appIdentifier: app.appIdentifier || undefined,
    appVersion: app.appVersion || undefined,
    appBuildVersion: app.appBuildVersion || undefined,
    ...(await readCheckedOutCommitAsync(repositoryDirectory)),
  };

  const variables = { buildId, metadata };
  await saveBuildMetadataAsync(ctx, variables, {
    savedValues: 'the name, identifier and version of the built app',
    reason:
      'these values cannot be added after it finishes, and the install link of the build needs them',
  });
}

export async function saveBuildNumberInBuildMetadataAsync(
  ctx: CustomBuildContext<BuildJob>,
  {
    applicationIdentifiers,
    buildNumber,
    logger,
  }: { applicationIdentifiers: string[]; buildNumber: string; logger: bunyan }
): Promise<void> {
  const buildId = ctx.env.EAS_BUILD_ID;
  const isSavedFromFinishedApp = runsDefaultFlow(ctx.job) || hasStep(ctx.job, 'eas/upload_app');
  if (!buildId || isSavedFromFinishedApp) {
    return;
  }
  const appIdentifier = ctx.metadata?.appIdentifier;
  const isForAnotherApp =
    !!appIdentifier &&
    applicationIdentifiers.length > 0 &&
    !applicationIdentifiers.includes(appIdentifier);
  if (isForAnotherApp) {
    logger.info(
      `The build number ${buildNumber} is not saved to this build on EAS, because it is for "${applicationIdentifiers.join('", "')}" and the build is for "${appIdentifier}".`
    );
    return;
  }
  const variables = { buildId, metadata: { appBuildVersion: buildNumber } };
  await saveBuildMetadataAsync(ctx, variables, {
    savedValues: `the build number ${buildNumber}`,
    reason: 'later jobs, for example a submit job, read this number from the build',
  });
  logger.info(`Saved the build number ${buildNumber} to this build on EAS.`);
}

async function saveBuildMetadataAsync(
  { graphqlClient }: CustomBuildContext<BuildJob>,
  variables: {
    buildId: string;
    metadata: AppMetadata & Pick<Metadata, 'gitCommitHash' | 'gitCommitMessage'>;
  },
  { savedValues, reason }: { savedValues: string; reason: string }
): Promise<void> {
  try {
    await requestGraphqlDataWithRetriesAsync(
      () => graphqlClient.mutation(UPDATE_BUILD_METADATA_MUTATION, variables).toPromise(),
      { operation: 'build_metadata.update' }
    );
  } catch (error) {
    throw new SystemError(
      `EAS could not save ${savedValues} to this build: ${describeError(error)}\nThe build fails because ${reason}. Run the build again, and contact Expo support if it keeps failing.`,
      { cause: error }
    );
  }
}

async function readCheckedOutCommitAsync(
  repositoryDirectory: string
): Promise<{ gitCommitHash?: string; gitCommitMessage?: string }> {
  try {
    const { stdout } = await spawn('git', ['--no-pager', 'log', '-1', '--pretty=%H%n%B'], {
      cwd: repositoryDirectory,
      stdio: 'pipe',
    });
    const [hash, ...messageLines] = stdout.split('\n');
    const { gitCommitHash, gitCommitMessage } = sanitizeMetadata({
      gitCommitHash: hash,
      gitCommitMessage: truncateGitCommitMessage(messageLines.join('\n').trim()) || undefined,
    });
    return { gitCommitHash, gitCommitMessage };
  } catch (error) {
    Sentry.capture('Failed to read the commit of the checkout', error as Error);
    return {};
  }
}

function truncateGitCommitMessage(message: string): string {
  if (message.length <= GIT_COMMIT_MESSAGE_MAX_LENGTH) {
    return message;
  }
  const truncated = message
    .substring(0, GIT_COMMIT_MESSAGE_MAX_LENGTH - 3)
    .replace(/[\uD800-\uDBFF]$/, '');
  return `${truncated}...`;
}
