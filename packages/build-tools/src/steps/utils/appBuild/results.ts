import { UserError } from '@expo/eas-build-job';
import { BuildStepGlobalContext } from '@expo/steps';

import { ExportOptions } from '../../functions/xcode/buildXcodeProject';
import { PackagedVariant } from '../android/gradleVariants';
import { XcodeTargetWithBundleIdentifier } from '../ios/xcodeProject/pbxproj';

interface XcodeSigning {
  xcodeprojPath: string;
  buildConfiguration: string;
  targets: XcodeTargetWithBundleIdentifier[];
  exportOptions: ExportOptions;
}

interface SharedStepResults {
  reservedBuildNumbers: { applicationIdentifier: string; buildNumber: string }[];
  appliedBuildNumber?: { applicationIdentifiers: string[]; buildNumber: string };
  packagedVariantsByDryRun: Map<string, PackagedVariant[]>;
  xcodeSignings: XcodeSigning[];
  gradleCertificateSha256?: string;
  compiledApps: { files: string[]; sdk?: string }[];
}

const resultsByGlobalContext = new WeakMap<BuildStepGlobalContext, SharedStepResults>();

export function getSharedStepResults(global: BuildStepGlobalContext): SharedStepResults {
  let results = resultsByGlobalContext.get(global);
  if (!results) {
    results = {
      reservedBuildNumbers: [],
      packagedVariantsByDryRun: new Map(),
      xcodeSignings: [],
      compiledApps: [],
    };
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
