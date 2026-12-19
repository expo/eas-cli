import { BuildJob, Builder } from '@expo/eas-build-job';
import { BuildStep, BuildStepGlobalContext } from '@expo/steps';

import { createGradleBuildSteps } from './gradle';
import { createXcodeBuildSteps } from './xcode';
import { CustomBuildContext } from '../customBuildContext';

type CreateBuilderSteps = (
  globalCtx: BuildStepGlobalContext,
  ctx: CustomBuildContext<BuildJob>
) => BuildStep[];

export const createStepsByBuilder: Record<Builder, CreateBuilderSteps> = {
  [Builder.XCODE]: createXcodeBuildSteps,
  [Builder.GRADLE]: createGradleBuildSteps,
};
