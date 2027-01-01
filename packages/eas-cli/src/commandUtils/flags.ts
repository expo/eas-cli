import { Flags } from '@oclif/core';
import { isCI } from '../utils/ci';

export function isNonInteractiveByDefault(): boolean {
  return isCI() || !process.stdin.isTTY;
}

export const EasNonInteractiveAndJsonFlags = {
  json: Flags.boolean({
    description:
      'Enable JSON output, non-JSON messages will be printed to stderr. Implies --non-interactive.',
  }),
  'non-interactive': Flags.boolean({
    description: 'Run the command in non-interactive mode.',
    default: () => Promise.resolve(isNonInteractiveByDefault()),
    noCacheDefault: true,
  }),
};

export const EasBuildProfileFlag = {
  profile: Flags.string({
    char: 'e',
    description:
      'Name of the build profile from eas.json. Required in non-interactive mode if eas.json has more than one build profile.',
    helpValue: 'PROFILE_NAME',
  }),
};

export const EasIosTargetFlag = {
  target: Flags.string({
    description:
      'Name of the iOS target. Required in non-interactive mode if the app has more than one target.',
    helpValue: 'TARGET_NAME',
  }),
};

/** For a command in which only --set uses the target. */
export const EasIosTargetForSetFlag = {
  target: Flags.string({
    description:
      'Name of the iOS target for --set. Required in non-interactive mode if the app has more than one target.',
    helpValue: 'TARGET_NAME',
    dependsOn: ['set'],
  }),
};

export const EasProjectIdFlag = {
  'project-id': Flags.string({
    description: 'EAS project ID (defaults to the project ID of the current directory)',
  }),
};

export function resolveNonInteractiveAndJsonFlags(flags: {
  json?: boolean;
  'non-interactive'?: boolean;
}): { json: boolean; nonInteractive: boolean } {
  const json = flags.json ?? false;
  const nonInteractive = flags['non-interactive'] || json;
  return { json, nonInteractive };
}

export const EasEnvironmentFlagParameters = {
  description: "Environment variable's environment, e.g. 'production', 'preview', 'development'",
};

export const EASEnvironmentFlag = {
  environment: Flags.string({
    description: "Environment variable's environment, e.g. 'production', 'preview', 'development'",
  }),
};

export const EASMultiEnvironmentFlag = {
  environment: Flags.string({
    ...EasEnvironmentFlagParameters,
    multiple: true,
  }),
};

export const EASVariableFormatFlag = {
  format: Flags.option({
    description: 'Output format',
    options: ['long', 'short'] as const,
    default: 'short',
  })(),
};

export const EASVariableVisibilityFlag = {
  visibility: Flags.option({
    description: 'Visibility of the variable',
    options: ['plaintext', 'sensitive', 'secret'] as const,
  })(),
};

export type EASEnvironmentVariableScopeFlagValue = 'project' | 'account';

export const EASEnvironmentVariableScopeFlag = {
  scope: Flags.option({
    description: 'Scope for the variable',
    options: ['project', 'account'] as const,
    default: 'project',
  })(),
};

export const EASNonInteractiveFlag = {
  'non-interactive': Flags.boolean({
    description: 'Run the command in non-interactive mode.',
    // eslint-disable-next-line async-protect/async-suffix
    default: async () => {
      return isNonInteractiveByDefault();
    },
    noCacheDefault: true,
  }),
};

export const EasJsonOnlyFlag = {
  json: Flags.boolean({
    description: 'Enable JSON output, non-JSON messages will be printed to stderr.',
  }),
};

export const EasUpdateEnvironmentFlag = {
  environment: Flags.string({
    description:
      'Environment to use for the server-side defined EAS environment variables during command execution, e.g. "production", "preview", "development".',
    required: false,
    default: undefined,
  }),
};

export const EasUpdateEnvironmentRequiredFlag = {
  environment: Flags.string({
    description:
      'Environment to use for the server-side defined EAS environment variables during command execution, e.g. "production", "preview", "development". Required for projects using Expo SDK 55 or greater.',
    required: false,
    default: undefined,
  }),
};
