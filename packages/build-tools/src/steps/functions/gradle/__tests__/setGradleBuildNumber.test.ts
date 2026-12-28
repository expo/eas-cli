import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../../__tests__/utils/context';
import { createSetGradleBuildNumberBuildFunction } from '../setGradleBuildNumber';

const VARIANTS = [
  { projectDir: '/repository/app', projectPath: ':app', variant: 'release' },
  { projectDir: '/repository/second', projectPath: ':second', variant: 'paidRelease' },
];

function createSetStep(
  callInputs: Record<string, unknown>
): ReturnType<
  ReturnType<typeof createSetGradleBuildNumberBuildFunction>['createBuildStepFromFunctionCall']
> {
  return createSetGradleBuildNumberBuildFunction().createBuildStepFromFunctionCall(
    createGlobalContextMock(),
    { callInputs }
  );
}

describe(createSetGradleBuildNumberBuildFunction, () => {
  it('writes an init script with the build number and the listed variants', async () => {
    const step = createSetStep({ variants: JSON.stringify(VARIANTS), build_number: '58' });

    await step.executeAsync();

    const initScript = vol.readFileSync(step.outputById.init_script_path.value!, 'utf8') as string;
    expect(initScript).toContain('def versionCode = 58\n');
    const [, variantsBase64] = /new String\('([A-Za-z0-9+/=]+)'\.decodeBase64\(\)/.exec(
      initScript
    )!;
    expect(JSON.parse(Buffer.from(variantsBase64, 'base64').toString())).toEqual(VARIANTS);
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'The build sets the version code to 58 for the variant "release" of ":app", the variant "paidRelease" of ":second".'
    );
  });
});
