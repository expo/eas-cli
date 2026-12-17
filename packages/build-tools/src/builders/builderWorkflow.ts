import { BuildJob, ErrorCode, JobSchema, SystemError, UserError } from '@expo/eas-build-job';
import { BuildStepGlobalContext, BuildWorkflow, errors } from '@expo/steps';

import { prepareProjectForStepsAsync } from './prepareProjectForSteps';
import { Artifacts, BuildContext } from '../context';
import { CustomBuildContext } from '../customBuildContext';

type CreateWorkflowAsync<TJob extends BuildJob> = (
  globalContext: BuildStepGlobalContext,
  customBuildCtx: CustomBuildContext<TJob>,
  hooks: TJob['hooks']
) => Promise<BuildWorkflow>;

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

export async function runBuilderWorkflowAsync<TJob extends BuildJob>(
  ctx: BuildContext<TJob>,
  createWorkflowAsync: CreateWorkflowAsync<TJob>,
  afterRunAsync?: () => Promise<void>
): Promise<Artifacts> {
  validateBuilderJob(ctx.job);

  const { customBuildCtx, workflow } = await prepareBuilderWorkflowAsync(ctx, createWorkflowAsync);
  try {
    await workflow.executeAsync();
  } catch (err: any) {
    err.artifacts = ctx.artifacts;
    throw err;
  } finally {
    await afterRunAsync?.();
    await customBuildCtx.drainPendingMetricUploads();
  }
  return ctx.artifacts;
}

async function prepareBuilderWorkflowAsync<TJob extends BuildJob>(
  ctx: BuildContext<TJob>,
  createWorkflowAsync: CreateWorkflowAsync<TJob>
): Promise<{ customBuildCtx: CustomBuildContext<TJob>; workflow: BuildWorkflow }> {
  const customBuildCtx = new CustomBuildContext(ctx);
  await prepareProjectForStepsAsync(ctx, customBuildCtx.projectSourceDirectory);
  const globalContext = new BuildStepGlobalContext(customBuildCtx, /* skipCleanup */ false);
  try {
    return {
      customBuildCtx,
      workflow: await createWorkflowAsync(globalContext, customBuildCtx, ctx.job.hooks),
    };
  } catch (parseError) {
    const reasons: unknown[] =
      parseError instanceof errors.BuildWorkflowError ? parseError.errors : [parseError];
    if (await isWorkflowValidWithoutHooksAsync(customBuildCtx, createWorkflowAsync)) {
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

async function isWorkflowValidWithoutHooksAsync<TJob extends BuildJob>(
  customBuildCtx: CustomBuildContext<TJob>,
  createWorkflowAsync: CreateWorkflowAsync<TJob>
): Promise<boolean> {
  try {
    await createWorkflowAsync(
      new BuildStepGlobalContext(customBuildCtx, /* skipCleanup */ false),
      customBuildCtx,
      /* hooks */ undefined
    );
    return true;
  } catch {
    return false;
  }
}
