import { FunctionStep, HookAnchorId } from '@expo/eas-build-job';
import assert from 'assert';

import { BuildRuntimePlatform } from './BuildRuntimePlatform';
import { BuildStep, BuildStepFunction } from './BuildStep';
import { BuildStepCompositeFunctionScope } from './BuildStepCompositeFunctionScope';
import { BuildStepGlobalContext } from './BuildStepContext';
import { BuildStepEnv } from './BuildStepEnv';
import { BuildStepInputProvider } from './BuildStepInput';
import { BuildStepOutputProvider } from './BuildStepOutput';
import { BuildConfigError } from './errors';
import { createCustomFunctionCall } from './utils/customFunction';

export type BuildFunctionById = Record<string, BuildFunction>;
export type BuildFunctionCallInputs = Record<string, unknown>;

export function createBuildFunctionByIdMapping(
  buildFunctions: readonly BuildFunction[]
): BuildFunctionById {
  const buildFunctionById: BuildFunctionById = {};
  for (const buildFunction of buildFunctions) {
    const fullId = buildFunction.getFullId();
    // Without the fence, last-write-wins would let the provider's array order
    // silently decide which implementation a `uses:` step resolves to.
    if (buildFunctionById[fullId] !== undefined) {
      throw new BuildConfigError(`Build function with id ${fullId} is already defined.`);
    }
    buildFunctionById[fullId] = buildFunction;
  }
  return buildFunctionById;
}

export function createBuildStepsFromFunctionSteps(
  ctx: BuildStepGlobalContext,
  steps: readonly FunctionStep[],
  buildFunctions: readonly BuildFunction[]
): BuildStep[] {
  const buildFunctionById = createBuildFunctionByIdMapping(buildFunctions);
  return steps.map(step => {
    const buildFunction = buildFunctionById[step.uses];
    assert(buildFunction, `Build function with id ${step.uses} is not defined.`);
    return buildFunction.createBuildStepFromFunctionStep(ctx, step);
  });
}

export class BuildFunction {
  public readonly namespace?: string;
  public readonly id: string;
  public readonly name?: string;
  public readonly supportedRuntimePlatforms?: BuildRuntimePlatform[];
  public readonly inputProviders?: BuildStepInputProvider[];
  public readonly outputProviders?: BuildStepOutputProvider[];
  public readonly command?: string;
  public readonly customFunctionModulePath?: string;
  public readonly fn?: BuildStepFunction;
  public readonly shell?: string;
  public readonly rejectsUnknownInputs?: boolean;
  public readonly __metricsId?: string;
  // The hook anchor this function declares itself as (the `__metricsId`
  // pattern). Registry-typed, so an unregistered anchor is a compile error;
  // a step-level `__hook_id` stamp overrides it (see
  // StepsConfigParser.resolveStepAnchor for the resolution rules).
  public readonly __hookId?: HookAnchorId;

  constructor({
    namespace,
    id,
    name,
    supportedRuntimePlatforms,
    inputProviders,
    outputProviders,
    command,
    fn,
    customFunctionModulePath,
    shell,
    rejectsUnknownInputs,
    __metricsId,
    __hookId,
  }: {
    namespace?: string;
    id: string;
    name?: string;
    supportedRuntimePlatforms?: BuildRuntimePlatform[];
    inputProviders?: BuildStepInputProvider[];
    outputProviders?: BuildStepOutputProvider[];
    command?: string;
    customFunctionModulePath?: string;
    fn?: BuildStepFunction;
    shell?: string;
    rejectsUnknownInputs?: boolean;
    __metricsId?: string;
    __hookId?: HookAnchorId;
  }) {
    assert(
      command !== undefined || fn !== undefined || customFunctionModulePath !== undefined,
      'Either command, fn or path must be defined.'
    );

    assert(!(command !== undefined && fn !== undefined), 'Command and fn cannot be both set.');
    assert(
      !(command !== undefined && customFunctionModulePath !== undefined),
      'Command and path cannot be both set.'
    );
    assert(
      !(fn !== undefined && customFunctionModulePath !== undefined),
      'Fn and path cannot be both set.'
    );

    this.namespace = namespace;
    this.id = id;
    this.name = name;
    this.supportedRuntimePlatforms = supportedRuntimePlatforms;
    this.inputProviders = inputProviders;
    this.outputProviders = outputProviders;
    this.command = command;
    this.fn = fn;
    this.shell = shell;
    this.rejectsUnknownInputs = rejectsUnknownInputs;
    this.customFunctionModulePath = customFunctionModulePath;
    this.__metricsId = __metricsId;
    this.__hookId = __hookId;
  }

  public getFullId(): string {
    return this.namespace === undefined ? this.id : `${this.namespace}/${this.id}`;
  }

  public createBuildStepFromFunctionStep(
    ctx: BuildStepGlobalContext,
    step: FunctionStep
  ): BuildStep {
    return this.createBuildStepFromFunctionCall(ctx, {
      id: step.id,
      name: step.name,
      callInputs: step.with,
      interpolableInputIds: step.__interpolable_inputs,
      workingDirectory: step.working_directory,
      shell: step.shell,
      env: step.env,
      ifCondition: step.if,
    });
  }

  public createBuildStepFromFunctionCall(
    ctx: BuildStepGlobalContext,
    {
      id,
      name,
      callInputs = {},
      interpolableInputIds,
      workingDirectory,
      shell,
      env,
      ifCondition,
      compositeFunctionScope,
      timeoutMs,
    }: {
      id?: string;
      name?: string;
      callInputs?: BuildFunctionCallInputs;
      interpolableInputIds?: readonly string[];
      workingDirectory?: string;
      shell?: string;
      env?: BuildStepEnv;
      ifCondition?: string;
      compositeFunctionScope?: BuildStepCompositeFunctionScope;
      timeoutMs?: number;
    } = {}
  ): BuildStep {
    const buildStepId = BuildStep.getNewId(id);
    const buildStepName = name ?? this.name;
    const buildStepDisplayName = buildStepName ?? id ?? this.getFullId();

    const inputs = this.inputProviders?.map(inputProvider => {
      const input = inputProvider(ctx, buildStepId);
      if (input.id in callInputs) {
        input.set(callInputs[input.id], {
          literal: interpolableInputIds !== undefined && !interpolableInputIds.includes(input.id),
        });
      }
      return input;
    });
    if (this.rejectsUnknownInputs) {
      this.assertInputsAreKnown(
        Object.keys(callInputs),
        (inputs ?? []).map(input => input.id)
      );
    }
    const outputs = this.outputProviders?.map(outputProvider => outputProvider(ctx, buildStepId));

    return new BuildStep(ctx, {
      id: buildStepId,
      displayName: buildStepDisplayName,
      command: this.command,
      fn:
        this.fn ??
        (this.customFunctionModulePath
          ? createCustomFunctionCall(this.customFunctionModulePath)
          : undefined),
      workingDirectory,
      inputs,
      outputs,
      shell,
      supportedRuntimePlatforms: this.supportedRuntimePlatforms,
      env,
      ifCondition,
      compositeFunctionScope,
      timeoutMs,
      __metricsId: this.__metricsId,
      // The declaration does not survive composite function expansion: hooks
      // never fire around steps inside a composite function, so an expanded
      // step must not carry an anchor mark for any discovery mechanism
      // (parse-time or a future runtime scan) to find.
      __hookId: compositeFunctionScope === undefined ? this.__hookId : undefined,
    });
  }

  private assertInputsAreKnown(callInputIds: string[], knownInputIds: string[]): void {
    const unknownInputIds = callInputIds.filter(id => !knownInputIds.includes(id));
    if (unknownInputIds.length === 0) {
      return;
    }
    const unknownInputs = unknownInputIds.map(id => `"${id}"`).join(', ');
    const problem =
      knownInputIds.length === 0
        ? `"${this.getFullId()}" has no inputs, so remove ${unknownInputs} from "with".`
        : `"${this.getFullId()}" has no input ${unknownInputs}. Its inputs are: ${knownInputIds.join(', ')}. Check the spelling.`;
    throw new BuildConfigError(
      `${problem} A setting of the whole job belongs in the job or in eas.json, not in a step.`
    );
  }
}
