import { BuildJob, BuildMode } from '@expo/eas-build-job';

export function usesCustomBuildRunner(job: BuildJob): boolean {
  return job.builder === undefined && [BuildMode.CUSTOM, BuildMode.REPACK].includes(job.mode);
}
