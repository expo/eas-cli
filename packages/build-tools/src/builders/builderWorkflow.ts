import {
  BuildJob,
  BuildPhase,
  ErrorCode,
  JobSchema,
  SystemError,
  UserError,
} from '@expo/eas-build-job';
import { asyncResult } from '@expo/results';
import {
  BuildStepGlobalContext,
  BuildWorkflow,
  StepsConfigParser,
  buildLocalCompositeFunctionCatalogAsync,
  createLocalCompositeFunctionLoader,
  errors,
} from '@expo/steps';
import assert from 'node:assert';
import path from 'node:path';
import nullthrows from 'nullthrows';

import { builderDefinitions } from './builderDefinitions';
import { prepareProjectForStepsAsync } from './prepareProjectForSteps';
import { createHookError } from '../common/hookableBuildPhase';
import { Artifacts, BuildContext } from '../context';
import { CustomBuildContext } from '../customBuildContext';
import { getEasFunctionGroups } from '../steps/easFunctionGroups';
import { getEasFunctions } from '../steps/easFunctions';
import { uploadJobOutputsToWwwAsync } from '../utils/outputs';

export function validateBuilderJob(job: BuildJob): void {
  const { error } = JobSchema.validate(job, {
    allowUnknown: true,
    convert: false,
    abortEarly: false,
  });
  if (error) {
    throw new SystemError(
      `EAS created a build job that is not valid: ${error.message}. Your project did not cause this. Run the build again, and contact Expo support if it keeps failing.`,
      { trackingCode: 'INVALID_BUILDER_JOB' }
    );
  }
}

export async function runBuilderWorkflowAsync(ctx: BuildContext<BuildJob>): Promise<Artifacts> {
  validateBuilderJob(ctx.job);
  const { builder } = ctx.job;
  assert(builder !== undefined, 'The builder workflow runs jobs with a builder only.');

  const { customBuildCtx, globalContext, workflow } = await prepareBuilderWorkflowAsync(ctx);
  try {
    const runResult = await asyncResult(executeWorkflowAsync(workflow));
    const uploadResult = ctx.job.outputs
      ? await asyncResult(
          ctx.runBuildPhase(BuildPhase.COMPLETE_JOB, async () => {
            await uploadJobOutputsToWwwAsync(globalContext, {
              logger: ctx.logger,
              expoApiV2BaseUrl: nullthrows(
                ctx.expoApiV2BaseUrl,
                'expoApiV2BaseUrl is required to upload the outputs of a job'
              ),
            });
          })
        )
      : undefined;
    runResult.enforceValue();
    uploadResult?.enforceValue();
  } catch (err: any) {
    err.artifacts = ctx.artifacts;
    throw err;
  } finally {
    await builderDefinitions[builder].afterRunAsync?.(ctx);
    await customBuildCtx.drainPendingMetricUploads();
  }
  return ctx.artifacts;
}

async function executeWorkflowAsync(workflow: BuildWorkflow): Promise<void> {
  try {
    await workflow.executeAsync();
  } catch (err) {
    if (workflow.hookKeyOfFirstError && !(err instanceof SystemError)) {
      throw createHookError(workflow.hookKeyOfFirstError, err);
    }
    throw err;
  }
}

async function prepareBuilderWorkflowAsync(ctx: BuildContext<BuildJob>): Promise<{
  customBuildCtx: CustomBuildContext<BuildJob>;
  globalContext: BuildStepGlobalContext;
  workflow: BuildWorkflow;
}> {
  const customBuildCtx = new CustomBuildContext(ctx);
  await prepareProjectForStepsAsync(ctx, customBuildCtx.projectSourceDirectory);
  const globalContext = new BuildStepGlobalContext(customBuildCtx, /* skipCleanup */ false);
  try {
    return {
      customBuildCtx,
      globalContext,
      workflow: await createBuilderWorkflowAsync(globalContext, customBuildCtx, ctx.job.hooks),
    };
  } catch (parseError) {
    const reasons: unknown[] =
      parseError instanceof errors.BuildWorkflowError ? parseError.errors : [parseError];
    const reasonMessages = reasons
      .map(reason => (reason instanceof Error ? reason.message : String(reason)))
      .join('; ');
    if (await isWorkflowValidWithoutHooksAsync(customBuildCtx)) {
      throw new UserError(
        ErrorCode.HOOKS_ERROR,
        `The job's hooks are invalid: ${reasonMessages}. Hooks use the same syntax as workflow steps.`,
        { cause: parseError }
      );
    }
    if (ctx.job.steps) {
      throw new UserError(
        'EAS_BUILD_INVALID_STEPS',
        `The job's steps are invalid. Fix the "steps" of the job in the workflow file. Reason: ${reasonMessages}`,
        { cause: parseError }
      );
    }
    if (parseError instanceof errors.BuildWorkflowError) {
      for (const err of parseError.errors) {
        ctx.logger.error({ err });
      }
    }
    throw parseError;
  }
}

async function isWorkflowValidWithoutHooksAsync(
  customBuildCtx: CustomBuildContext<BuildJob>
): Promise<boolean> {
  try {
    await createBuilderWorkflowAsync(
      new BuildStepGlobalContext(customBuildCtx, /* skipCleanup */ false),
      customBuildCtx,
      /* hooks */ undefined
    );
    return true;
  } catch {
    return false;
  }
}

export async function createBuilderWorkflowAsync(
  globalContext: BuildStepGlobalContext,
  customBuildCtx: CustomBuildContext<BuildJob>,
  hooks: BuildJob['hooks']
): Promise<BuildWorkflow> {
  const { job, logger } = customBuildCtx;
  const steps = job.steps ?? [{ uses: 'eas/build' }];
  const projectRoot = path.join(
    customBuildCtx.projectSourceDirectory,
    job.projectRootDirectory ?? '.'
  );
  return await new StepsConfigParser(globalContext, {
    steps,
    hooks,
    externalFunctions: getEasFunctions(customBuildCtx),
    externalFunctionGroups: getEasFunctionGroups(customBuildCtx),
    compositeFunctionCatalog: await buildLocalCompositeFunctionCatalogAsync(projectRoot, {
      rootSteps: steps,
      logger,
    }),
    loadCompositeFunction: createLocalCompositeFunctionLoader(projectRoot, { logger }),
  }).parseAsync();
}
