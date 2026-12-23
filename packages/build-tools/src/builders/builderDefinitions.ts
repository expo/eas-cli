import { BuildJob, Builder, FunctionStep } from '@expo/eas-build-job';
import { BuildFunction } from '@expo/steps';

import { gradleBuilderDefinition } from './gradle';
import { xcodeBuilderDefinition } from './xcode';
import { BuildContext } from '../context';
import { CustomBuildContext } from '../customBuildContext';

export interface BuilderDefinition {
  getSteps: (job: BuildJob, projectDirectory: string | undefined) => FunctionStep[];
  getFunctions: (ctx: CustomBuildContext<BuildJob>) => BuildFunction[];
  afterRunAsync?: (ctx: BuildContext<BuildJob>) => Promise<void>;
}

export const builderDefinitions: Record<Builder, BuilderDefinition> = {
  [Builder.XCODE]: xcodeBuilderDefinition,
  [Builder.GRADLE]: gradleBuilderDefinition,
};
