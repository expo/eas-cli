import { UserError } from '@expo/eas-build-job';
import { BuildStepGlobalContext } from '@expo/steps';

import { PackagedVariant } from '../android/gradleVariants';

interface SharedStepResults {
  reservedBuildNumbers: { applicationIdentifier: string; buildNumber: string }[];
  appliedBuildNumber?: { applicationIdentifiers: string[]; buildNumber: string };
  packagedVariantsByDryRun: Map<string, PackagedVariant[]>;
}

const resultsByGlobalContext = new WeakMap<BuildStepGlobalContext, SharedStepResults>();

export function getSharedStepResults(global: BuildStepGlobalContext): SharedStepResults {
  let results = resultsByGlobalContext.get(global);
  if (!results) {
    results = { reservedBuildNumbers: [], packagedVariantsByDryRun: new Map() };
    resultsByGlobalContext.set(global, results);
  }
  return results;
}

export function createDifferentResultsError(
  problem: string,
  { stepId, inputId }: { stepId: string; inputId: string }
): UserError {
  return new UserError(
    'EAS_STEP_DIFFERENT_RESULTS',
    `${problem}, so "${stepId}" cannot choose one. Set "${inputId}" in "with" to the value that you want, for example the output of a step that has an "id": "\${{ steps.my_step.outputs.${inputId} }}".`
  );
}
