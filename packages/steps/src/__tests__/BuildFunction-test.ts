import { createGlobalContextMock } from './utils/context';
import { GENERATED_STEP_ID_REGEX } from './utils/stepId';
import { BuildFunction, createBuildStepsFromFunctionSteps } from '../BuildFunction';
import { BuildStep, BuildStepFunction } from '../BuildStep';
import {
  BuildStepInput,
  BuildStepInputProvider,
  BuildStepInputValueTypeName,
} from '../BuildStepInput';
import { BuildStepOutput, BuildStepOutputProvider } from '../BuildStepOutput';
import { BuildConfigError } from '../errors';

describe(BuildFunction, () => {
  describe('constructor', () => {
    it('throws when command fn and customFunctionModulePath is not set', () => {
      expect(() => {
        // eslint-disable-next-line no-new
        new BuildFunction({
          id: 'test1',
        });
      }).toThrowError(/Either command, fn or path must be defined/);
    });

    it('throws when command and fn are both set', () => {
      expect(() => {
        // eslint-disable-next-line no-new
        new BuildFunction({
          id: 'test1',
          command: 'echo 123',
          fn: () => {},
        });
      }).toThrowError(/Command and fn cannot be both set/);
    });

    it('throws when command and customFunctionModulePath are both set', () => {
      expect(() => {
        // eslint-disable-next-line no-new
        new BuildFunction({
          id: 'test1',
          command: 'echo 123',
          customFunctionModulePath: 'test',
        });
      }).toThrowError(/Command and path cannot be both set/);
    });

    it('throws when fn and customFunctionModulePath are both set', () => {
      expect(() => {
        // eslint-disable-next-line no-new
        new BuildFunction({
          id: 'test1',
          fn: () => {},
          customFunctionModulePath: 'test',
        });
      }).toThrowError(/Fn and path cannot be both set/);
    });
  });

  describe(BuildFunction.prototype.getFullId, () => {
    test('namespace is not defined', () => {
      const buildFunction = new BuildFunction({
        id: 'upload_artifacts',
        name: 'Test function',
        command: 'echo 123',
      });
      expect(buildFunction.getFullId()).toBe('upload_artifacts');
    });
    test('namespace is defined', () => {
      const buildFunction = new BuildFunction({
        namespace: 'eas',
        id: 'upload_artifacts',
        name: 'Test function',
        command: 'echo 123',
      });
      expect(buildFunction.getFullId()).toBe('eas/upload_artifacts');
    });
  });

  describe(BuildFunction.prototype.createBuildStepFromFunctionCall, () => {
    it('returns a BuildStep object', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command: 'echo 123',
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step).toBeInstanceOf(BuildStep);
      expect(step.id).toMatch(GENERATED_STEP_ID_REGEX);
      expect(step.displayName).toBe('Test function');
      expect(step.command).toBe('echo 123');
    });
    it('works with build step function', () => {
      const ctx = createGlobalContextMock();
      const fn: BuildStepFunction = () => {};
      const buildFunction = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        fn,
      });
      const step = buildFunction.createBuildStepFromFunctionCall(ctx, {
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step).toBeInstanceOf(BuildStep);
      expect(step.displayName).toBe('Test function');
      expect(step.fn).toBe(fn);
    });
    it('stamps the declared hook anchor on created build steps', () => {
      const ctx = createGlobalContextMock();
      const buildFunction = new BuildFunction({
        namespace: 'eas',
        id: 'install_node_modules',
        command: 'npm install',
        __hookId: 'install_node_modules',
      });
      const step = buildFunction.createBuildStepFromFunctionCall(ctx, {
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step.__hookId).toBe('install_node_modules');
    });
    it('passes the function metrics id to created build steps', () => {
      const ctx = createGlobalContextMock();
      const buildFunction = new BuildFunction({
        id: 'test1',
        command: 'echo 123',
        __metricsId: 'eas/test1',
      });
      const step = buildFunction.createBuildStepFromFunctionCall(ctx, {
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step.__metricsId).toBe('eas/test1');
    });
    it('works with custom JS/TS function', () => {
      const ctx = createGlobalContextMock();
      const buildFunction = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        customFunctionModulePath: './customFunctionTest',
      });
      const step = buildFunction.createBuildStepFromFunctionCall(ctx, {
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step).toBeInstanceOf(BuildStep);
      expect(step.displayName).toBe('Test function');
      expect(step.fn).toEqual(expect.any(Function));
    });
    it('uses the function id as the display name when the function name is not defined', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({
        namespace: 'eas',
        id: 'test1',
        command: 'echo 123',
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step.displayName).toBe('eas/test1');
    });
    it('can override id and shell from function definition', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command: 'echo 123',
        shell: '/bin/bash',
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        id: 'test2',
        shell: '/bin/zsh',
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(func.id).toBe('test1');
      expect(func.shell).toBe('/bin/bash');
      expect(step.id).toBe('test2');
      expect(step.shell).toBe('/bin/zsh');
      expect(step.displayName).toBe('Test function');
    });
    it('creates function inputs and outputs', () => {
      const ctx = createGlobalContextMock();
      const inputProviders: BuildStepInputProvider[] = [
        BuildStepInput.createProvider({
          id: 'input1',
          defaultValue: true,
          allowedValueTypeName: BuildStepInputValueTypeName.BOOLEAN,
          required: true,
        }),
        BuildStepInput.createProvider({
          id: 'input2',
          required: true,
          allowedValueTypeName: BuildStepInputValueTypeName.STRING,
        }),
        BuildStepInput.createProvider({
          id: 'input3',
          defaultValue: 1,
          allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
          required: true,
        }),
        BuildStepInput.createProvider({
          id: 'input4',
          defaultValue: { a: 1 },
          allowedValueTypeName: BuildStepInputValueTypeName.JSON,
          required: true,
        }),
        BuildStepInput.createProvider({
          id: 'input5',
          defaultValue: '${ eas.job.version.buildNumber }',
          allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
          required: true,
        }),
      ];
      const outputProviders: BuildStepOutputProvider[] = [
        BuildStepOutput.createProvider({ id: 'output1', required: true }),
        BuildStepOutput.createProvider({ id: 'output2', required: true }),
      ];
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command:
          'echo ${ inputs.input1 } ${ inputs.input2 }\nset-output output1 value1\nset-output output2 value2',
        inputProviders,
        outputProviders,
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        callInputs: {
          input1: true,
          input2: 'def',
        },
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(func.inputProviders?.[0]).toBe(inputProviders[0]);
      expect(func.inputProviders?.[1]).toBe(inputProviders[1]);
      expect(func.inputProviders?.[2]).toBe(inputProviders[2]);
      expect(func.inputProviders?.[3]).toBe(inputProviders[3]);
      expect(func.outputProviders?.[0]).toBe(outputProviders[0]);
      expect(func.outputProviders?.[1]).toBe(outputProviders[1]);
      expect(step.inputs?.[0].id).toBe('input1');
      expect(step.inputs?.[1].id).toBe('input2');
      expect(step.inputs?.[2].id).toBe('input3');
      expect(step.outputById.output1).toBeDefined();
      expect(step.outputById.output2).toBeDefined();
    });
    it('passes values to build inputs', () => {
      const ctx = createGlobalContextMock();
      const inputProviders: BuildStepInputProvider[] = [
        BuildStepInput.createProvider({
          id: 'input1',
          defaultValue: 'xyz1',
          required: true,
          allowedValueTypeName: BuildStepInputValueTypeName.STRING,
        }),
        BuildStepInput.createProvider({
          id: 'input2',
          defaultValue: 'xyz2',
          required: true,
          allowedValueTypeName: BuildStepInputValueTypeName.STRING,
        }),
        BuildStepInput.createProvider({
          id: 'input3',
          defaultValue: true,
          allowedValueTypeName: BuildStepInputValueTypeName.BOOLEAN,
          required: true,
        }),
        BuildStepInput.createProvider({
          id: 'input4',
          defaultValue: {
            a: 1,
          },
          allowedValueTypeName: BuildStepInputValueTypeName.JSON,
          required: true,
        }),
      ];
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command: 'echo ${ inputs.input1 } ${ inputs.input2 }',
        inputProviders,
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        id: 'buildStep1',
        callInputs: {
          input1: 'abc',
          input2: 'def',
          input3: false,
          input4: {
            b: 2,
          },
        },
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(
        step.inputs?.[0].getValue({
          interpolationContext: ctx.getInterpolationContext(),
        })
      ).toBe('abc');
      expect(
        step.inputs?.[1].getValue({
          interpolationContext: ctx.getInterpolationContext(),
        })
      ).toBe('def');
      expect(
        step.inputs?.[2].getValue({
          interpolationContext: ctx.getInterpolationContext(),
        })
      ).toBe(false);
      expect(
        step.inputs?.[3].getValue({
          interpolationContext: ctx.getInterpolationContext(),
        })
      ).toMatchObject({
        b: 2,
      });
    });
    it('ignores a name in the call that is not an input', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({ namespace: 'eas', id: 'test1', fn: () => {} });
      expect(() =>
        func.createBuildStepFromFunctionCall(ctx, { callInputs: { unknown: 'abc' } })
      ).not.toThrow();
    });

    describe('with rejectsUnknownInputs', () => {
      function createFunction(inputIds: string[]): BuildFunction {
        return new BuildFunction({
          namespace: 'eas',
          id: 'test1',
          fn: () => {},
          inputProviders: inputIds.map(id =>
            BuildStepInput.createProvider({
              id,
              required: false,
              allowedValueTypeName: BuildStepInputValueTypeName.STRING,
            })
          ),
          rejectsUnknownInputs: true,
        });
      }

      it.each([
        ['no "with"', undefined],
        ['an empty "with"', {}],
        ['the name of an input in "with"', { xcode_scheme: 'MyApp' }],
      ])('accepts a call that has %s', (_description, callInputs) => {
        const func = createFunction(['project_directory', 'xcode_scheme']);
        expect(() =>
          func.createBuildStepFromFunctionCall(createGlobalContextMock(), { callInputs })
        ).not.toThrow();
      });

      it('refuses a name that is not an input and lists the inputs', () => {
        const func = createFunction(['project_directory', 'xcode_scheme']);
        expect(() =>
          func.createBuildStepFromFunctionCall(createGlobalContextMock(), {
            callInputs: { xcode_schem: 'MyApp', project_directory: 'ios' },
          })
        ).toThrow(
          new BuildConfigError(
            '"eas/test1" has no input "xcode_schem". Its inputs are: project_directory, xcode_scheme. Check the spelling. A setting of the whole job belongs in the job or in eas.json, not in a step.'
          )
        );
      });

      it('refuses every name when the function has no inputs', () => {
        const func = createFunction([]);
        expect(() =>
          func.createBuildStepFromFunctionStep(createGlobalContextMock(), {
            uses: 'eas/test1',
            with: { gradle_command: 'assembleRelease', flavor: 'free' },
          })
        ).toThrow(
          new BuildConfigError(
            '"eas/test1" has no inputs, so remove "gradle_command", "flavor" from "with". A setting of the whole job belongs in the job or in eas.json, not in a step.'
          )
        );
      });
    });

    it('passes env to build step', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command: 'echo ${ inputs.input1 } ${ inputs.input2 }',
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        id: 'buildStep1',
        workingDirectory: ctx.defaultWorkingDirectory,
        env: {
          ENV1: 'env1',
          ENV2: 'env2',
        },
      });
      expect(step.stepEnvOverrides).toMatchObject({
        ENV1: 'env1',
        ENV2: 'env2',
      });
    });
    it('passes ifCondition to build step', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command: 'echo test',
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        id: 'buildStep1',
        workingDirectory: ctx.defaultWorkingDirectory,
        ifCondition: '${ always() }',
      });
      expect(step.ifCondition).toBe('${ always() }');
    });
    it('passes __metricsId to build step', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command: 'echo test',
        __metricsId: 'eas/test',
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        id: 'buildStep1',
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step.__metricsId).toBe('eas/test');
    });
    it('has undefined __metricsId when not provided on function', () => {
      const ctx = createGlobalContextMock();
      const func = new BuildFunction({
        id: 'test1',
        name: 'Test function',
        command: 'echo test',
      });
      const step = func.createBuildStepFromFunctionCall(ctx, {
        id: 'buildStep1',
        workingDirectory: ctx.defaultWorkingDirectory,
      });
      expect(step.__metricsId).toBeUndefined();
    });
  });
});

describe(createBuildStepsFromFunctionSteps, () => {
  const sayHi = new BuildFunction({
    namespace: 'eas',
    id: 'say_hi',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'name',
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
        required: true,
      }),
    ],
    command: 'echo "Hi, ${ inputs.name }!"',
  });
  const sayBye = new BuildFunction({ namespace: 'eas', id: 'say_bye', command: 'echo "Bye!"' });

  it('creates one step for each function step, in order, with what the function step sets', () => {
    const ctx = createGlobalContextMock();

    const steps = createBuildStepsFromFunctionSteps(
      ctx,
      [
        { uses: 'eas/say_bye' },
        {
          id: 'greet',
          name: 'Greet',
          uses: 'eas/say_hi',
          working_directory: 'app',
          env: { GREETING: 'Hi' },
          if: '${{ always() }}',
          with: { name: 'Expo' },
        },
      ],
      [sayHi, sayBye]
    );

    expect(steps.map(step => step.command)).toEqual([
      'echo "Bye!"',
      'echo "Hi, ${ inputs.name }!"',
    ]);
    expect(steps[0].id).toMatch(GENERATED_STEP_ID_REGEX);
    expect(steps[1]).toMatchObject({
      id: 'greet',
      displayName: 'Greet',
      stepEnvOverrides: { GREETING: 'Hi' },
      ifCondition: '${{ always() }}',
    });
    expect(steps[1].ctx.relativeWorkingDirectory).toBe('app');
    expect(steps[1].inputs![0].rawValue).toBe('Expo');
  });

  it('throws when two functions have the same ID', () => {
    expect(() =>
      createBuildStepsFromFunctionSteps(createGlobalContextMock(), [], [sayBye, sayBye])
    ).toThrow('Build function with id eas/say_bye is already defined.');
  });
});
