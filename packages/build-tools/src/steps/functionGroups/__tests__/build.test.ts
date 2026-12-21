import { BuildJob, Platform } from '@expo/eas-build-job';

import { createGlobalContextMock, createTestBuildContext } from '../../../__tests__/utils/context';
import { createTestXcodeSimulatorJob } from '../../../__tests__/utils/job';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { CustomBuildContext } from '../../../customBuildContext';
import { createEasBuildBuildFunctionGroup } from '../build';

function createMockBuildToolsContext(
  overrides: Partial<{
    platform: Platform;
    simulator: boolean;
    buildCredentials: Record<string, unknown>;
  }> = {}
): CustomBuildContext<BuildJob> {
  return {
    job: {
      platform: overrides.platform ?? Platform.ANDROID,
      simulator: overrides.simulator ?? false,
      secrets: overrides.buildCredentials
        ? { buildCredentials: overrides.buildCredentials }
        : undefined,
    },
  } as unknown as CustomBuildContext<BuildJob>;
}

describe(createEasBuildBuildFunctionGroup, () => {
  describe('working_directory input', () => {
    it('does not set working directory on steps when not provided (Android)', () => {
      const buildToolsContext = createMockBuildToolsContext({ platform: Platform.ANDROID });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx);

      for (const step of steps) {
        // Without working_directory, only installPods would have a relative dir (iOS only).
        // On Android, no step should have a relative working directory.
        expect(step.ctx.relativeWorkingDirectory).toBeUndefined();
      }
    });

    it('sets working directory on all steps except checkout (Android)', () => {
      const buildToolsContext = createMockBuildToolsContext({ platform: Platform.ANDROID });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx, {
        callInputs: { working_directory: './my-app' },
      });

      const checkoutStep = steps.find(s => s.displayName === 'Checkout');
      expect(checkoutStep).toBeDefined();
      expect(checkoutStep!.ctx.relativeWorkingDirectory).toBeUndefined();

      const nonCheckoutSteps = steps.filter(s => s.displayName !== 'Checkout');
      expect(nonCheckoutSteps.length).toBeGreaterThan(0);
      for (const step of nonCheckoutSteps) {
        expect(step.ctx.relativeWorkingDirectory).toBe('./my-app');
      }
    });

    it('sets working directory on all steps except checkout (iOS simulator)', () => {
      const buildToolsContext = createMockBuildToolsContext({
        platform: Platform.IOS,
        simulator: true,
      });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx, {
        callInputs: { working_directory: './my-app' },
      });

      const checkoutStep = steps.find(s => s.displayName === 'Checkout');
      expect(checkoutStep).toBeDefined();
      expect(checkoutStep!.ctx.relativeWorkingDirectory).toBeUndefined();

      const nonCheckoutSteps = steps.filter(s => s.displayName !== 'Checkout');
      expect(nonCheckoutSteps.length).toBeGreaterThan(0);
      for (const step of nonCheckoutSteps) {
        expect(step.ctx.relativeWorkingDirectory).toBeDefined();
        expect(step.ctx.relativeWorkingDirectory).toContain('my-app');
      }
    });

    it('sets working directory on all steps except checkout (iOS with credentials)', () => {
      const buildToolsContext = createMockBuildToolsContext({
        platform: Platform.IOS,
        buildCredentials: { test: {} },
      });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx, {
        callInputs: { working_directory: './my-app' },
      });

      const checkoutStep = steps.find(s => s.displayName === 'Checkout');
      expect(checkoutStep).toBeDefined();
      expect(checkoutStep!.ctx.relativeWorkingDirectory).toBeUndefined();

      const nonCheckoutSteps = steps.filter(s => s.displayName !== 'Checkout');
      expect(nonCheckoutSteps.length).toBeGreaterThan(0);
      for (const step of nonCheckoutSteps) {
        expect(step.ctx.relativeWorkingDirectory).toBeDefined();
        expect(step.ctx.relativeWorkingDirectory).toContain('my-app');
      }
    });

    it('wires configure_ios_credentials target_names into configure_ios_version', () => {
      const buildToolsContext = createMockBuildToolsContext({
        platform: Platform.IOS,
        buildCredentials: { test: {} },
      });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx, {
        callInputs: { working_directory: './my-app' },
      });

      const configureIosVersionStep = steps.find(s => s.displayName === 'Configure iOS version');
      const targetNamesInput = configureIosVersionStep?.inputs?.find(
        input => input.id === 'target_names'
      );

      expect(configureIosVersionStep).toBeDefined();
      expect(targetNamesInput?.rawValue).toBe(
        '${{ steps.configure_ios_credentials.outputs.target_names }}'
      );
    });

    it.each([
      ['Android without credentials', { platform: Platform.ANDROID }],
      ['Android with credentials', { platform: Platform.ANDROID, buildCredentials: { test: {} } }],
      ['iOS simulator', { platform: Platform.IOS, simulator: true }],
      ['iOS with credentials', { platform: Platform.IOS, buildCredentials: { test: {} } }],
    ])('wires the uploaded archive path into the update step (%s)', (_label, overrides) => {
      const buildToolsContext = createMockBuildToolsContext(overrides);
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx);

      const updateStep = steps.find(s => s.displayName === 'Update resolved version');
      const archivePathInput = updateStep?.inputs?.find(
        input => input.id === 'application_archive_path'
      );
      expect(updateStep).toBeDefined();
      expect(archivePathInput?.rawValue).toBe(
        '${ steps.find_and_upload_build_artifacts.application_archive_path }'
      );

      // The step ID must be assigned explicitly: an auto-generated ID makes the input
      // interpolation throw "Step ... does not exist" before the function body runs.
      const uploadStepIndex = steps.findIndex(s => s.id === 'find_and_upload_build_artifacts');
      expect(uploadStepIndex).toBeGreaterThan(-1);
      expect(steps[uploadStepIndex].displayName).toBe('Find and upload build artifacts');
      expect(uploadStepIndex).toBeLessThan(steps.indexOf(updateStep!));
    });

    it('composes working directory with installPods step-level ./ios dir (iOS)', () => {
      const buildToolsContext = createMockBuildToolsContext({
        platform: Platform.IOS,
        simulator: true,
      });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx, {
        callInputs: { working_directory: './my-app' },
      });

      const installPodsStep = steps.find(s => s.displayName === 'Install Pods');
      expect(installPodsStep).toBeDefined();
      expect(installPodsStep!.ctx.relativeWorkingDirectory).toBe('my-app/ios');
    });

    it('uses ./ios for installPods when no working_directory provided (iOS)', () => {
      const buildToolsContext = createMockBuildToolsContext({
        platform: Platform.IOS,
        simulator: true,
      });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx);

      const installPodsStep = steps.find(s => s.displayName === 'Install Pods');
      expect(installPodsStep).toBeDefined();
      expect(installPodsStep!.ctx.relativeWorkingDirectory).toBe('./ios');
    });

    it('restores and saves caches around an iOS simulator build', () => {
      const buildToolsContext = createMockBuildToolsContext({
        platform: Platform.IOS,
        simulator: true,
      });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx);
      const stepNames = steps.map(step => step.displayName);
      const restoreCacheIndex = stepNames.indexOf('Restore Cache');
      const installPodsIndex = stepNames.indexOf('Install Pods');
      const saveCacheIndex = stepNames.indexOf('Save Cache');

      expect(restoreCacheIndex).toBeGreaterThan(-1);
      expect(restoreCacheIndex).toBeLessThan(installPodsIndex);
      expect(saveCacheIndex).toBeGreaterThan(installPodsIndex);

      const restoreCacheStep = steps[restoreCacheIndex];
      expect(restoreCacheStep.inputs?.find(input => input.id === 'simulator')?.rawValue).toBe(true);
    });

    it('sets working directory on all steps except checkout (Android with credentials)', () => {
      const buildToolsContext = createMockBuildToolsContext({
        platform: Platform.ANDROID,
        buildCredentials: { test: {} },
      });
      const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
      const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx, {
        callInputs: { working_directory: './my-app' },
      });

      const checkoutStep = steps.find(s => s.displayName === 'Checkout');
      expect(checkoutStep).toBeDefined();
      expect(checkoutStep!.ctx.relativeWorkingDirectory).toBeUndefined();

      const nonCheckoutSteps = steps.filter(s => s.displayName !== 'Checkout');
      expect(nonCheckoutSteps.length).toBeGreaterThan(0);
      for (const step of nonCheckoutSteps) {
        expect(step.ctx.relativeWorkingDirectory).toBe('./my-app');
      }
    });
  });

  describe('in a job with a builder', () => {
    function getWorkingDirectoryByFunction(
      projectDirectory: string | undefined,
      workingDirectory: string | undefined
    ): Record<string, string | undefined> {
      const functionGroup = createEasBuildBuildFunctionGroup(
        new CustomBuildContext(
          createTestBuildContext(createTestXcodeSimulatorJob({ projectDirectory }))
        )
      );
      const steps = functionGroup.createBuildStepsFromFunctionGroupCall(
        createGlobalContextMock({ logger: createMockLogger() }),
        {
          callInputs: workingDirectory === undefined ? {} : { working_directory: workingDirectory },
        }
      );
      return Object.fromEntries(
        steps.map(step => [step.__metricsId, step.ctx.relativeWorkingDirectory])
      );
    }

    it('runs the steps of the builder, from its own functions and the EAS functions', () => {
      expect(Object.keys(getWorkingDirectoryByFunction('ios', undefined))).toEqual([
        'eas/checkout',
        'eas/install_xcode_pods',
        'eas/detect_xcode_project',
        'eas/build_xcode_project',
        'eas/verify_ios_app',
        'eas/update_remote_build_metadata',
        'eas/upload_artifact',
      ]);
    });

    it.each([
      ['the project directory of the job without working_directory', 'ios', undefined, 'ios'],
      ['the project directory of the job under working_directory', 'ios', './my-app', 'my-app/ios'],
      ['working_directory when the job has no project directory', undefined, './my-app', 'my-app'],
      ['a project directory from the repository root as it is', '/ios', './my-app', '/ios'],
    ])('builds in %s', (_description, projectDirectory, workingDirectory, expectedDirectory) => {
      const workingDirectoryByFunction = getWorkingDirectoryByFunction(
        projectDirectory,
        workingDirectory
      );

      expect(workingDirectoryByFunction).toMatchObject({
        'eas/checkout': undefined,
        'eas/install_xcode_pods': expectedDirectory,
        'eas/detect_xcode_project': expectedDirectory,
        'eas/build_xcode_project': expectedDirectory,
        'eas/verify_ios_app': undefined,
      });
    });
  });

  it('throws for generic jobs (no platform)', () => {
    const buildToolsContext = {
      job: { platform: undefined },
    } as unknown as CustomBuildContext<BuildJob>;
    const functionGroup = createEasBuildBuildFunctionGroup(buildToolsContext);
    const globalCtx = createGlobalContextMock({ logger: createMockLogger() });

    expect(() => functionGroup.createBuildStepsFromFunctionGroupCall(globalCtx)).toThrow(
      'Build function group is not supported in generic jobs.'
    );
  });

  describe('embedded bundle upload', () => {
    function getStepNames(
      options: Parameters<typeof createMockBuildToolsContext>[0],
      { sdkVersion, env = {} }: { sdkVersion?: string; env?: Record<string, string> }
    ): string[] {
      const functionGroup = createEasBuildBuildFunctionGroup(createMockBuildToolsContext(options));
      const globalCtx = createGlobalContextMock({
        logger: createMockLogger(),
        staticContextContent: { metadata: sdkVersion ? { sdkVersion } : null },
      });
      globalCtx.updateEnv(env);
      return functionGroup
        .createBuildStepsFromFunctionGroupCall(globalCtx)
        .map(step => step.displayName);
    }

    it.each([
      ['Android', { platform: Platform.ANDROID }],
      ['Android with credentials', { platform: Platform.ANDROID, buildCredentials: { test: {} } }],
      ['iOS with credentials', { platform: Platform.IOS, buildCredentials: { test: {} } }],
    ])('uploads the embedded bundle after the build artifacts on SDK 58 (%s)', (_, options) => {
      const stepNames = getStepNames(options, { sdkVersion: '58.0.0' });

      expect(stepNames.indexOf('Upload embedded bundle')).toBe(
        stepNames.indexOf('Find and upload build artifacts') + 1
      );
    });

    it.each([
      ['Android', { platform: Platform.ANDROID }],
      ['Android with credentials', { platform: Platform.ANDROID, buildCredentials: { test: {} } }],
      ['iOS with credentials', { platform: Platform.IOS, buildCredentials: { test: {} } }],
    ])('passes ignore_error to the embedded bundle step (%s)', (_, options) => {
      const functionGroup = createEasBuildBuildFunctionGroup(createMockBuildToolsContext(options));
      const globalCtx = createGlobalContextMock({
        logger: createMockLogger(),
        staticContextContent: { metadata: { sdkVersion: '58.0.0' } },
      });

      const uploadStep = functionGroup
        .createBuildStepsFromFunctionGroupCall(globalCtx)
        .find(step => step.displayName === 'Upload embedded bundle');

      expect(uploadStep).toBeDefined();
      expect(uploadStep!.inputs?.find(input => input.id === 'ignore_error')?.rawValue).toBe(true);
    });

    it('does not upload the embedded bundle on SDK 57 without the opt-in', () => {
      expect(getStepNames({}, { sdkVersion: '57.0.0' })).not.toContain('Upload embedded bundle');
    });

    it('uploads the embedded bundle on SDK 57 with the opt-in', () => {
      expect(
        getStepNames(
          {},
          { sdkVersion: '57.0.0', env: { EAS_UPDATE_EXPERIMENTAL_UPLOAD_EMBEDDED_BUNDLE: '1' } }
        )
      ).toContain('Upload embedded bundle');
    });

    it('does not upload the embedded bundle for iOS simulator builds', () => {
      expect(
        getStepNames({ platform: Platform.IOS, simulator: true }, { sdkVersion: '58.0.0' })
      ).not.toContain('Upload embedded bundle');
    });
  });
});
