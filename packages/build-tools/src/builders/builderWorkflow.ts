import { BuildJob, ErrorCode, JobSchema, SystemError, UserError } from '@expo/eas-build-job';
import {
  BuildStepGlobalContext,
  BuildWorkflow,
  StepsConfigParser,
  createLocalCompositeFunctionLoader,
  errors,
} from '@expo/steps';
import assert from 'node:assert';
import path from 'node:path';

import { builderDefinitions } from './builderDefinitions';
import { prepareProjectForStepsAsync } from './prepareProjectForSteps';
import { Artifacts, BuildContext } from '../context';
import { CustomBuildContext } from '../customBuildContext';
import { getEasFunctionGroups } from '../steps/easFunctionGroups';
import { getEasFunctions } from '../steps/easFunctions';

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

  const { customBuildCtx, workflow } = await prepareBuilderWorkflowAsync(ctx);
  try {
    await workflow.executeAsync();
  } catch (err: any) {
    err.artifacts = ctx.artifacts;
    throw err;
  } finally {
    await builderDefinitions[builder].afterRunAsync?.(ctx);
    await customBuildCtx.drainPendingMetricUploads();
  }
  return ctx.artifacts;
}

async function prepareBuilderWorkflowAsync(
  ctx: BuildContext<BuildJob>
): Promise<{ customBuildCtx: CustomBuildContext<BuildJob>; workflow: BuildWorkflow }> {
  const customBuildCtx = new CustomBuildContext(ctx);
  await prepareProjectForStepsAsync(ctx, customBuildCtx.projectSourceDirectory);
  const globalContext = new BuildStepGlobalContext(customBuildCtx, /* skipCleanup */ false);
  try {
    return {
      customBuildCtx,
      workflow: await createBuilderWorkflowAsync(globalContext, customBuildCtx, ctx.job.hooks),
    };
  } catch (parseError) {
    const reasons: unknown[] =
      parseError instanceof errors.BuildWorkflowError ? parseError.errors : [parseError];
    if (await isWorkflowValidWithoutHooksAsync(customBuildCtx)) {
      throw new UserError(
        ErrorCode.HOOKS_ERROR,
        `The job's hooks are invalid: ${reasons
          .map(reason => (reason instanceof Error ? reason.message : String(reason)))
          .join('; ')}. Hooks use the same syntax as workflow steps.`,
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
  return await new StepsConfigParser(globalContext, {
    steps: [{ uses: 'eas/build' }],
    hooks,
    externalFunctions: getEasFunctions(customBuildCtx),
    externalFunctionGroups: getEasFunctionGroups(customBuildCtx),
    loadCompositeFunction: createLocalCompositeFunctionLoader(
      path.join(
        customBuildCtx.projectSourceDirectory,
        customBuildCtx.job.projectRootDirectory ?? '.'
      ),
      { logger: customBuildCtx.logger }
    ),
  }).parseAsync();
}
