import { BuildJob, Platform } from '@expo/eas-build-job';
import { BuildStep, BuildStepGlobalContext } from '@expo/steps';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { CustomBuildContext } from '../../../customBuildContext';
import { AndroidEmulatorUtils } from '../../../utils/AndroidEmulatorUtils';
import { createEasMaestroTestFunctionGroup } from '../maestroTest';

const PLACEHOLDERS = '${ eas.env.SECRET } ${{ env.SECRET }}';

function createGlobalContext(): BuildStepGlobalContext {
  const globalCtx = createGlobalContextMock({
    logger: createMockLogger(),
    staticContextContent: {
      github: {
        event: {
          pull_request: {
            title: `flow.yaml ${PLACEHOLDERS}`,
            body: `app ${PLACEHOLDERS}`,
          },
        },
      },
    },
  });
  globalCtx.updateEnv({ SECRET: 'top-secret', IMAGE: `image ${PLACEHOLDERS}`, EMPTY: '' });
  return globalCtx;
}

function createSteps(
  platform: Platform,
  globalCtx: BuildStepGlobalContext,
  callInputs: Record<string, unknown>
): BuildStep[] {
  const buildToolsContext = { job: { platform } } as unknown as CustomBuildContext<BuildJob>;
  return createEasMaestroTestFunctionGroup(buildToolsContext).createBuildStepsFromFunctionGroupCall(
    globalCtx,
    { callInputs }
  );
}

function findStep(steps: BuildStep[], displayName: string): BuildStep {
  const step = steps.find(s => s.displayName === displayName);
  expect(step).toBeDefined();
  return step!;
}

describe(createEasMaestroTestFunctionGroup, () => {
  describe('flow_path input', () => {
    it('creates one step per flow path', () => {
      const steps = createSteps(Platform.IOS, createGlobalContext(), {
        flow_path: 'flows/a.yaml\n\nflows/b.yaml\n',
      });

      const flowSteps = steps.filter(s => s.displayName.startsWith('maestro test '));
      expect(flowSteps.map(s => s.stepEnvOverrides.__MAESTRO_FLOW_PATH)).toEqual([
        'flows/a.yaml',
        'flows/b.yaml',
      ]);
    });

    it('passes the resolved value through env and keeps it out of the command', () => {
      const steps = createSteps(Platform.IOS, createGlobalContext(), {
        flow_path: '${{ github.event.pull_request.title }}',
      });

      const flowStep = findStep(steps, `maestro test flow.yaml ${PLACEHOLDERS}`);
      expect(flowStep.command).toBe('maestro test "$__MAESTRO_FLOW_PATH"');
      expect(flowStep.stepEnvOverrides).toEqual({
        __MAESTRO_FLOW_PATH: `flow.yaml ${PLACEHOLDERS}`,
      });
    });
  });

  describe('app_path input', () => {
    it.each([
      [Platform.IOS, 'Install app to Simulator'],
      [Platform.ANDROID, 'Install app to Emulator'],
    ])(
      'passes the resolved value through env and keeps it out of the command (%s)',
      (platform, displayName) => {
        const steps = createSteps(platform, createGlobalContext(), {
          flow_path: 'flows/a.yaml',
          app_path: '${{ github.event.pull_request.body }}',
        });

        const installStep = findStep(steps, displayName);
        expect(installStep.command).toContain('SEARCH_PATH="$__MAESTRO_APP_SEARCH_PATH"');
        expect(installStep.command).not.toContain(PLACEHOLDERS);
        expect(installStep.stepEnvOverrides).toEqual({
          __MAESTRO_APP_SEARCH_PATH: `app ${PLACEHOLDERS}`,
        });
      }
    );

    it.each([
      [Platform.IOS, 'Install app to Simulator', 'ios/build/Build/Products/*simulator/*.app'],
      [Platform.ANDROID, 'Install app to Emulator', 'android/app/build/outputs/**/*.apk'],
    ])('uses the default search path when not provided (%s)', (platform, displayName, expected) => {
      const steps = createSteps(platform, createGlobalContext(), { flow_path: 'flows/a.yaml' });

      expect(findStep(steps, displayName).stepEnvOverrides).toEqual({
        __MAESTRO_APP_SEARCH_PATH: expected,
      });
    });
  });

  describe('android_emulator_system_image_package input', () => {
    it('passes the resolved value to the emulator step as a literal', () => {
      const globalCtx = createGlobalContext();
      const steps = createSteps(Platform.ANDROID, globalCtx, {
        flow_path: 'flows/a.yaml',
        android_emulator_system_image_package: '${{ env.IMAGE }}',
      });

      const emulatorStep = findStep(steps, 'Start Android Emulator');
      const input = emulatorStep.inputs?.find(i => i.id === 'system_image_package');
      expect(input?.rawValue).toBe(`image ${PLACEHOLDERS}`);
      expect(input?.getValue({ interpolationContext: globalCtx.getInterpolationContext() })).toBe(
        `image ${PLACEHOLDERS}`
      );
    });

    it.each(['${{ env.UNSET }}', '${{ env.EMPTY }}'])(
      'keeps the emulator step default when the value resolves to nothing (%s)',
      expression => {
        const globalCtx = createGlobalContext();
        const steps = createSteps(Platform.ANDROID, globalCtx, {
          flow_path: 'flows/a.yaml',
          android_emulator_system_image_package: expression,
        });

        const emulatorStep = findStep(steps, 'Start Android Emulator');
        const input = emulatorStep.inputs?.find(i => i.id === 'system_image_package');
        expect(input?.getValue({ interpolationContext: globalCtx.getInterpolationContext() })).toBe(
          AndroidEmulatorUtils.defaultSystemImagePackage
        );
      }
    );

    it('keeps the emulator step default when not provided', () => {
      const steps = createSteps(Platform.ANDROID, createGlobalContext(), {
        flow_path: 'flows/a.yaml',
      });

      const emulatorStep = findStep(steps, 'Start Android Emulator');
      const input = emulatorStep.inputs?.find(i => i.id === 'system_image_package');
      expect(input?.rawValue).toBe(AndroidEmulatorUtils.defaultSystemImagePackage);
    });
  });
});
