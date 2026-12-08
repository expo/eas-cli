import { BuildJob, ErrorCode, UserError } from '@expo/eas-build-job';
import { BuildStepGlobalContext, BuildWorkflow, errors } from '@expo/steps';

import { prepareProjectForStepsAsync } from './prepareProjectForSteps';
import { BuildContext } from '../context';
import { CustomBuildContext } from '../customBuildContext';

type CreateWorkflowAsync<TJob extends BuildJob> = (
  globalContext: BuildStepGlobalContext,
  customBuildCtx: CustomBuildContext<TJob>,
  hooks: TJob['hooks']
) => Promise<BuildWorkflow>;

export async function prepareBuilderWorkflowAsync<TJob extends BuildJob>(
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
