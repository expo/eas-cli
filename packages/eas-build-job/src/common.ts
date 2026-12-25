import Joi from 'joi';
import semver from 'semver';
import { z } from 'zod';

import { BuildPhase, BuildPhaseResult } from './logs';
import { Step, StepZ, validateSteps } from './step';

export enum BuildMode {
  BUILD = 'build',
  RESIGN = 'resign',
  CUSTOM = 'custom',
  REPACK = 'repack',
}

export enum Builder {
  XCODE = 'xcode',
  GRADLE = 'gradle',
}

export enum Workflow {
  GENERIC = 'generic',
  MANAGED = 'managed',
  UNKNOWN = 'unknown',
}

export enum Platform {
  ANDROID = 'android',
  IOS = 'ios',
}

export enum ArchiveSourceType {
  NONE = 'NONE',
  URL = 'URL',
  PATH = 'PATH',
  GCS = 'GCS',
  GIT = 'GIT',
  R2 = 'R2',
}

export enum BuildTrigger {
  EAS_CLI = 'EAS_CLI',
  GIT_BASED_INTEGRATION = 'GIT_BASED_INTEGRATION',
}

export type ArchiveSource =
  | { type: ArchiveSourceType.NONE }
  | { type: ArchiveSourceType.GCS; bucketKey: string; metadataLocation?: string }
  | { type: ArchiveSourceType.R2; bucketKey: string }
  | { type: ArchiveSourceType.URL; url: string }
  | { type: ArchiveSourceType.PATH; path: string }
  | {
      type: ArchiveSourceType.GIT;
      /** A Git ref - points to a branch head, tag head or a branch name. */
      gitRef: string | null;
      /**
       * Git commit hash.
       */
      gitCommitHash: string;
    };

export const ArchiveSourceSchema = Joi.object<ArchiveSource>({
  type: Joi.string()
    .valid(...Object.values(ArchiveSourceType))
    .required(),
})
  .when(Joi.object({ type: ArchiveSourceType.GCS }).unknown(), {
    then: Joi.object({
      type: Joi.string().valid(ArchiveSourceType.GCS).required(),
      bucketKey: Joi.string().required(),
      metadataLocation: Joi.string(),
    }),
  })
  .when(Joi.object({ type: ArchiveSourceType.URL }).unknown(), {
    then: Joi.object({
      type: Joi.string().valid(ArchiveSourceType.URL).required(),
      url: Joi.string().uri().required(),
    }),
  })
  .when(Joi.object({ type: ArchiveSourceType.GIT }).unknown(), {
    then: Joi.object({
      type: Joi.string().valid(ArchiveSourceType.GIT).required(),
      gitCommitHash: Joi.string().required(),
      gitRef: Joi.string().allow(null).required(),
    }),
  })
  .when(Joi.object({ type: ArchiveSourceType.PATH }).unknown(), {
    then: Joi.object({
      type: Joi.string().valid(ArchiveSourceType.PATH).required(),
      path: Joi.string().required(),
    }),
  });

export const ArchiveSourceSchemaZ = z.discriminatedUnion('type', [
  z.object({
    type: z.literal(ArchiveSourceType.GIT),
    gitRef: z.string().nullable(),
    gitCommitHash: z.string(),
  }),
  z.object({
    type: z.literal(ArchiveSourceType.PATH),
    path: z.string(),
  }),
  z.object({
    type: z.literal(ArchiveSourceType.URL),
    url: z.string().url(),
  }),
  z.object({
    type: z.literal(ArchiveSourceType.GCS),
    bucketKey: z.string(),
    metadataLocation: z.string().optional(),
  }),
  z.object({
    type: z.literal(ArchiveSourceType.NONE),
  }),
]);

export type Env = Record<string, string | undefined>;
export const EnvSchema = Joi.object().pattern(Joi.string(), Joi.string().optional());
export const EnvWithEmptyValuesSchema = Joi.object().pattern(
  Joi.string(),
  Joi.string().allow('').optional()
);

export type EnvironmentSecret = {
  name: string;
  type: EnvironmentSecretType;
  value: string;
};
export enum EnvironmentSecretType {
  STRING = 'string',
  FILE = 'file',
}
export const EnvironmentSecretsSchema = Joi.array().items(
  Joi.object({
    name: Joi.string().required(),
    value: Joi.string().allow('').required(),
    type: Joi.string()
      .valid(...Object.values(EnvironmentSecretType))
      .required(),
  })
);
export const EnvironmentSecretZ = z.object({
  name: z.string(),
  value: z.string(),
  type: z.nativeEnum(EnvironmentSecretType),
});

const StepsSchema = Joi.array()
  .items(Joi.any())
  .required()
  .custom(steps => validateSteps(steps), 'steps validation');

export type Hooks = Record<string, Step[]>;
export const HooksSchema = Joi.object().pattern(
  Joi.string(),
  Joi.array()
    .items(Joi.any())
    .required()
    .custom(steps => {
      if (steps.length === 0) {
        return steps;
      }
      return validateSteps(steps);
    }, 'steps validation')
);
export const HooksZ = z.record(z.string(), z.array(StepZ));

/** Worker-side SSH session settings for workflow VM jobs. Presence enables SSH. */
export type SshSettings = {
  idleTimeoutSeconds: number;
  /** The relay the worker dials. Per-deployment config; the public upterm host is not allowed. */
  relayServerUrl: string;
};
export const SshSettingsSchema = Joi.object({
  idleTimeoutSeconds: Joi.number().integer().min(0).max(3600).required(),
  relayServerUrl: Joi.string()
    .uri({ scheme: ['ws', 'wss'] })
    .required(),
});
export const SshSettingsZ = z.object({
  idleTimeoutSeconds: z.number().int().min(0).max(3600),
  relayServerUrl: z.url({ protocol: /^wss?$/ }),
});

export interface Cache {
  disabled: boolean;
  clear: boolean;
  key?: string;
  /**
   * @deprecated We don't cache anything by default anymore.
   */
  cacheDefaultPaths?: boolean;
  /**
   * @deprecated We use paths now since there is no default caching anymore.
   */
  customPaths?: string[];
  paths: string[];
}

export const CacheSchema = Joi.object({
  disabled: Joi.boolean().default(false),
  clear: Joi.boolean().default(false),
  key: Joi.string().allow('').max(128),
  cacheDefaultPaths: Joi.boolean(),
  customPaths: Joi.array().items(Joi.string()),
  paths: Joi.array().items(Joi.string()).default([]),
});

const GitHubContextZ = z.object({
  triggering_actor: z.string().optional(),
  event_name: z.enum(['push', 'pull_request', 'workflow_dispatch', 'schedule', 'issue_comment']),
  sha: z.string(),
  ref: z.string(),
  ref_name: z.string(),
  ref_type: z.string(),
  commit_message: z.string().optional(),
  label: z.string().optional(),
  repository: z.string().optional(),
  repository_owner: z.string().optional(),
  event: z
    .record(z.string(), z.unknown())
    .and(
      z.object({
        label: z
          .looseObject({
            name: z.string(),
          })
          .optional(),
        head_commit: z
          .looseObject({
            message: z.string(),
            id: z.string(),
          })
          .optional(),
        pull_request: z
          .looseObject({
            number: z.number(),
          })
          .optional(),
        number: z.number().optional(),
        schedule: z.string().optional(),
        inputs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      })
    )
    .optional(),
});

const AppStoreConnectContextZ = z.looseObject({
  app: z.looseObject({
    id: z.string(),
  }),
  app_version: z
    .looseObject({
      id: z.string(),
      state: z.enum([
        'accepted',
        'developer_rejected',
        'in_review',
        'invalid_binary',
        'metadata_rejected',
        'pending_apple_release',
        'pending_developer_release',
        'prepare_for_submission',
        'processing_for_distribution',
        'ready_for_distribution',
        'ready_for_review',
        'rejected',
        'replaced_with_new_version',
        'waiting_for_export_compliance',
        'waiting_for_review',
      ]),
    })
    .optional(),
  build_upload: z
    .looseObject({
      id: z.string(),
      state: z.enum(['awaiting_upload', 'processing', 'failed', 'complete']),
      cf_bundle_version: z.string().optional(),
      cf_bundle_short_version_string: z.string().optional(),
      platform: z.string().optional(),
      uploaded_date: z.string().optional(),
      created_date: z.string().optional(),
      build: z
        .looseObject({
          id: z.string(),
        })
        .optional(),
    })
    .optional(),
  external_beta: z
    .looseObject({
      id: z.string(),
      state: z.enum([
        'processing',
        'processing_exception',
        'missing_export_compliance',
        'ready_for_beta_testing',
        'in_beta_testing',
        'expired',
        'ready_for_beta_submission',
        'in_export_compliance_review',
        'waiting_for_beta_review',
        'in_beta_review',
        'beta_rejected',
        'beta_approved',
      ]),
    })
    .optional(),
  beta_feedback: z
    .looseObject({
      id: z.string(),
      type: z.enum(['crash', 'screenshot']),
      url: z.string(),
    })
    .optional(),
});

const SentryIssueContextZ = z.looseObject({
  id: z.string(),
  short_id: z.string().optional(),
  title: z.string().optional(),
  culprit: z.string().nullable().optional(),
  permalink: z.string().nullable().optional(),
  level: z.string().optional(),
  status: z.string().optional(),
  substatus: z.string().nullable().optional(),
  platform: z.string().nullable().optional(),
  first_seen: z.string().optional(),
  last_seen: z.string().optional(),
  priority: z.string().nullable().optional(),
  issue_category: z.string().optional(),
  issue_type: z.string().optional(),
  count: z.string().optional(),
  user_count: z.number().optional(),
  assigned_to: z
    .looseObject({
      type: z.string(),
      id: z.string(),
    })
    .nullable()
    .optional(),
  project: z.looseObject({
    id: z.string(),
    slug: z.string().optional(),
    name: z.string().optional(),
  }),
});

const SentryContextZ = z.looseObject({
  action: z.enum(['created', 'resolved', 'assigned', 'archived', 'unresolved']),
  issue: SentryIssueContextZ,
  actor: z
    .looseObject({
      type: z.string(),
      id: z.union([z.string(), z.number()]),
    })
    .optional(),
  resolution_type: z.string().optional(),
});

const ObserveContextZ = z.looseObject({
  event: z.looseObject({
    id: z.uuid(),
    type: z.enum(['new_error', 'error_occurrence']),
    scope: z.enum(['project', 'release']).optional(),
    release: z.looseObject({ type: z.enum(['build', 'update']), id: z.uuid() }).optional(),
    occurredAt: z.iso.datetime(),
    appId: z.uuid(),
    fingerprint: z.looseObject({
      value: z.string().min(1),
      version: z.string().min(1).nullable(),
    }),
    severity: z.enum(['fatal', 'error']),
    environment: z.string().nullable(),
    platform: z.enum(['ios', 'android']).nullable(),
    deviceOs: z.string().optional(),
    exception: z.looseObject({ type: z.string().nullable(), message: z.string().nullable() }),
  }),
});

export const StaticWorkflowInterpolationContextZ = z.object({
  after: z.record(
    z.string(),
    z.object({
      status: z.string(),
      outputs: z.record(z.string(), z.string().nullable()),
    })
  ),
  needs: z.record(
    z.string(),
    z.object({
      status: z.string(),
      outputs: z.record(z.string(), z.string().nullable()),
    })
  ),
  inputs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  github:
    // We need to .optional() to support jobs that are not triggered by a GitHub event.
    GitHubContextZ.optional(),
  workflow: z.looseObject({
    id: z.string(),
    name: z.string(),
    filename: z.string(),
    url: z.url(),
  }),
  app: z.looseObject({
    id: z.string(),
    slug: z.string(),
  }),
  account: z.looseObject({
    id: z.string(),
    name: z.string(),
  }),
  // We need to .optional() to support jobs that are not triggered by an App Store Connect event.
  app_store_connect: AppStoreConnectContextZ.optional(),
  // We need to .optional() to support jobs that are not triggered by a Sentry event.
  sentry: SentryContextZ.optional(),
  observe: ObserveContextZ.optional(),
});

export type StaticWorkflowInterpolationContext = z.infer<
  typeof StaticWorkflowInterpolationContextZ
>;

export type DynamicInterpolationContext = {
  env: Record<string, string | undefined>;
  success: () => boolean;
  failure: () => boolean;
  always: () => boolean;
  never: () => boolean;
  fromJSON: (value: string) => unknown;
  toJSON: (value: unknown) => string;
  contains: (value: string, substring: string) => boolean;
  startsWith: (value: string, prefix: string) => boolean;
  endsWith: (value: string, suffix: string) => boolean;
  hashFiles: (...globs: string[]) => string;
  replaceAll: (input: string, stringToReplace: string, replacementString: string) => string;
  substring: (input: string, start: number, end?: number) => string;
};

export type WorkflowInterpolationContext = StaticWorkflowInterpolationContext &
  DynamicInterpolationContext;

export type JobOutputs = Record<string, string>;
export const JobOutputsSchema = Joi.object<JobOutputs>().pattern(
  Joi.string(),
  Joi.string().allow('')
);
export const JobOutputsSchemaZ = z.record(z.string(), z.string());

export const CustomBuildConfigSchema = Joi.object().when('.mode', {
  is: [BuildMode.CUSTOM, BuildMode.REPACK],
  then: Joi.object().when('.customBuildConfig.path', {
    is: Joi.exist(),
    then: Joi.object({
      customBuildConfig: Joi.object({
        path: Joi.string().required(),
      }).required(),
      steps: Joi.any().strip(),
    }),
    otherwise: Joi.object({
      customBuildConfig: Joi.any().strip(),
      steps: StepsSchema,
    }),
  }),
  otherwise: Joi.object({
    customBuildConfig: Joi.any().strip(),
    steps: Joi.any().strip(),
  }),
});

export const BuilderJobForbiddenKeys = {
  buildProfile: Joi.forbidden(),
  updates: Joi.forbidden(),
  cache: Joi.forbidden(),
  developmentClient: Joi.forbidden(),
  version: Joi.forbidden(),
  buildArtifactPaths: Joi.forbidden(),
  username: Joi.forbidden(),
  customBuildConfig: Joi.forbidden(),
  experimental: Joi.forbidden(),
  githubTriggerOptions: Joi.forbidden(),
};

export const BuilderJobModeKeys = {
  mode: Joi.string().valid(BuildMode.BUILD, BuildMode.CUSTOM).default(BuildMode.BUILD),
  steps: Joi.when('mode', {
    is: BuildMode.CUSTOM,
    then: StepsSchema,
    otherwise: Joi.forbidden(),
  }),
  outputs: Joi.when('mode', {
    is: BuildMode.CUSTOM,
    then: JobOutputsSchema,
    otherwise: Joi.forbidden(),
  }),
};

export enum EasCliNpmTags {
  STAGING = 'latest-eas-build-staging',
  PRODUCTION = 'latest-eas-build',
}

/**
 * The `eas-cli` versions used by EAS Build for the staging and production
 * environments. Replaces the `latest-eas-build*` npm dist-tags: instead of
 * moving dist-tags, the versions are committed to `cli-versions.json` at the
 * root of the expo/eas-cli repository.
 */
export interface EasCliVersions {
  STAGING: string;
  PRODUCTION: string;
}

const SemverStringZ = z
  .string()
  .refine(value => semver.valid(value) !== null, { message: 'Expected a valid semver version.' });

const EasCliVersionsZ = z.object({
  STAGING: SemverStringZ,
  PRODUCTION: SemverStringZ,
});

const CLI_VERSIONS_URL = 'https://raw.githubusercontent.com/expo/eas-cli/main/cli-versions.json';
const CLI_VERSIONS_FETCH_TIMEOUT_MS = 10_000;

/**
 * Thrown by {@link fetchEasCliVersionsAsync} when the request does not complete
 * within {@link CLI_VERSIONS_FETCH_TIMEOUT_MS}. Callers can distinguish this
 * from other fetch failures (e.g. to report it separately).
 */
export class EasCliVersionsFetchTimeoutError extends Error {
  constructor(url: string, timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms fetching ${url}.`);
    this.name = 'EasCliVersionsFetchTimeoutError';
  }
}

/**
 * Fetches and parses `cli-versions.json` from the `main` branch of
 * expo/eas-cli. Throws {@link EasCliVersionsFetchTimeoutError} if the request
 * exceeds {@link CLI_VERSIONS_FETCH_TIMEOUT_MS}, or a generic error if the file
 * cannot be fetched or does not match the expected shape; callers should fall
 * back to {@link EasCliNpmTags}.
 */
export async function fetchEasCliVersionsAsync(): Promise<EasCliVersions> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CLI_VERSIONS_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(CLI_VERSIONS_URL, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Failed to fetch ${CLI_VERSIONS_URL} (HTTP ${response.status}).`);
    }
    return EasCliVersionsZ.parse(await response.json());
  } catch (error) {
    if (controller.signal.aborted) {
      throw new EasCliVersionsFetchTimeoutError(CLI_VERSIONS_URL, CLI_VERSIONS_FETCH_TIMEOUT_MS);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
