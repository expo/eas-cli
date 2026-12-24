import { BuildJob, BuildMode } from '@expo/eas-build-job';

import { createTestBuildContext } from '../../__tests__/utils/context';
import { createTestAndroidJob, createTestGradleJob } from '../../__tests__/utils/job';
import { CustomBuildContext } from '../../customBuildContext';
import { getEasFunctions } from '../easFunctions';

const APP_BUILD_STEPS = [
  'eas/xcode_configure_signing',
  'eas/gradle_configure_signing',
  'eas/reserve_build_number',
  'eas/set_build_number',
  'eas/xcode_build',
  'eas/gradle_build',
  'eas/upload_app',
];

function listAppBuildSteps(job: BuildJob): string[] {
  return getEasFunctions(new CustomBuildContext(createTestBuildContext(job)))
    .map(buildFunction => buildFunction.getFullId())
    .filter(id => APP_BUILD_STEPS.includes(id));
}

describe(getEasFunctions, () => {
  const customBuildConfig = { path: '.eas/build/test.yml' };

  it.each([
    ['a job with a builder', createTestGradleJob()],
    ['a job with a build profile', createTestAndroidJob()],
    [
      'a job with steps and a config file in the profile',
      {
        ...createTestAndroidJob(),
        steps: [{ uses: 'eas/checkout' }],
        customBuildConfig,
        mode: BuildMode.CUSTOM,
      },
    ],
  ])('has the steps that build an app in %s', (_description, job) => {
    expect(listAppBuildSteps(job)).toEqual(APP_BUILD_STEPS);
  });

  it('rejects an unknown name in "with" only for the steps that build an app', () => {
    const ctx = new CustomBuildContext(createTestBuildContext(createTestGradleJob()));

    expect(
      getEasFunctions(ctx)
        .filter(({ rejectsUnknownInputs }) => rejectsUnknownInputs)
        .map(buildFunction => buildFunction.getFullId())
    ).toEqual(APP_BUILD_STEPS);
  });

  it.each([
    [
      'a job that runs a config file',
      { ...createTestAndroidJob(), customBuildConfig, mode: BuildMode.CUSTOM },
    ],
    [
      'a repack job',
      {
        ...createTestAndroidJob(),
        steps: [{ uses: 'eas/checkout' }],
        mode: BuildMode.REPACK,
      },
    ],
  ])('does not have the steps that build an app in %s', (_description, job) => {
    expect(listAppBuildSteps(job)).toEqual([]);
  });
});
