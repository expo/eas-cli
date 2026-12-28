import { BuildMode, Job, errors } from '@expo/eas-build-job';

export function createUnknownJobError(job: Job): errors.ExpoError {
  return 'mode' in job && [BuildMode.CUSTOM, BuildMode.REPACK].includes(job.mode)
    ? new errors.UnknownCustomBuildError()
    : new errors.UnknownBuildError();
}
