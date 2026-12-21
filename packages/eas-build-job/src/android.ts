import { LoggerLevel } from '@expo/logger';
import Joi from 'joi';

import {
  ArchiveSource,
  ArchiveSourceSchema,
  BuildMode,
  BuildTrigger,
  Builder,
  BuilderJobForbiddenKeys,
  Cache,
  CacheSchema,
  CustomBuildConfigSchema,
  Env,
  EnvSchema,
  EnvWithEmptyValuesSchema,
  EnvironmentSecret,
  EnvironmentSecretsSchema,
  Hooks,
  HooksSchema,
  JobOutputs,
  JobOutputsSchema,
  Platform,
  SshSettings,
  SshSettingsSchema,
  StaticWorkflowInterpolationContext,
  StaticWorkflowInterpolationContextZ,
  Workflow,
} from './common';
import { Step } from './step';

export interface Keystore {
  dataBase64: string;
  keystorePassword: string;
  keyAlias: string;
  keyPassword?: string;
}

const KeystoreSchema = Joi.object({
  dataBase64: Joi.string().required(),
  keystorePassword: Joi.string().allow('').required(),
  keyAlias: Joi.string().required(),
  keyPassword: Joi.string().allow(''),
});

export enum BuildType {
  APK = 'apk',
  APP_BUNDLE = 'app-bundle',
}

export interface BuilderEnvironment {
  image?: string;
  node?: string;
  corepack?: boolean;
  pnpm?: string;
  yarn?: string;
  bun?: string;
  ndk?: string;
  env?: Env;
}

const BuilderEnvironmentSchema = Joi.object({
  image: Joi.string(),
  node: Joi.string(),
  corepack: Joi.boolean(),
  yarn: Joi.string(),
  pnpm: Joi.string(),
  bun: Joi.string(),
  ndk: Joi.string(),
  env: EnvSchema,
});

export interface BuildSecrets {
  buildCredentials?: {
    keystore: Keystore;
  };
  environmentSecrets?: EnvironmentSecret[];
  robotAccessToken?: string;
}

export interface Job {
  mode: BuildMode;
  builder?: Builder.GRADLE;
  type: Workflow;
  triggeredBy: BuildTrigger;
  projectArchive: ArchiveSource;
  platform: Platform.ANDROID;
  projectRootDirectory: string;
  buildProfile?: string;
  updates?: {
    channel?: string;
  };
  secrets?: BuildSecrets;
  builderEnvironment?: BuilderEnvironment;
  cache?: Cache;
  developmentClient?: boolean;
  version?: {
    versionCode?: string;
    /**
     * support for this field is implemented, but specifying it is disabled on schema level
     */
    versionName?: string;
    /**
     * support for this field is implemented, but specifying it is disabled on schema level
     */
    runtimeVersion?: string;
  };
  buildArtifactPaths?: string[];

  projectDirectory?: string;
  gradleCommand?: string;
  applicationArchivePath?: string;
  distribution?: 'store' | 'internal';
  credentials?: 'remote' | 'none';
  appIdentifier?: string;
  keystoreName?: string;
  autoIncrement?: boolean;

  buildType?: BuildType;
  username?: string;

  customBuildConfig?: {
    path: string;
  };
  hooks?: Hooks;
  ssh?: SshSettings;
  steps?: Step[];
  outputs?: JobOutputs;

  experimental?: {
    prebuildCommand?: string;
    uploadSourceMaps?: boolean;
    uploadDebugSymbols?: boolean;
  };
  expoBuildUrl?: string;
  githubTriggerOptions?: {
    autoSubmit: boolean;
    submitProfile?: string;
  };
  loggerLevel?: LoggerLevel;

  workflowInterpolationContext?: StaticWorkflowInterpolationContext;

  initiatingUserId: string;
  appId: string;

  environment?: string;
}

const SecretsSchema = Joi.object({
  buildCredentials: Joi.object({ keystore: KeystoreSchema.required() }),
  environmentSecrets: EnvironmentSecretsSchema,
  robotAccessToken: Joi.string(),
});

const BaseJobSchema = Joi.object({
  mode: Joi.string()
    .valid(BuildMode.BUILD, BuildMode.CUSTOM, BuildMode.REPACK)
    .default(BuildMode.BUILD),
  type: Joi.string()
    .valid(...Object.values(Workflow))
    .required(),
  triggeredBy: Joi.string()
    .valid(...Object.values(BuildTrigger))
    .default(BuildTrigger.EAS_CLI),
  projectArchive: ArchiveSourceSchema.required(),
  platform: Joi.string().valid(Platform.ANDROID).required(),
  projectRootDirectory: Joi.string().required(),
  buildProfile: Joi.when('triggeredBy', {
    is: BuildTrigger.GIT_BASED_INTEGRATION,
    then: Joi.string().required(),
    otherwise: Joi.string(),
  }),
  updates: Joi.object({
    channel: Joi.string(),
  }),
  secrets: Joi.when('mode', {
    is: Joi.string().valid(BuildMode.CUSTOM),
    then: SecretsSchema,
    otherwise: SecretsSchema.required(),
  }),
  builderEnvironment: BuilderEnvironmentSchema,
  cache: CacheSchema.default(),
  developmentClient: Joi.boolean(),
  version: Joi.object({
    versionCode: Joi.string().regex(/^\d+$/),
  }),
  buildArtifactPaths: Joi.array().items(Joi.string()),

  gradleCommand: Joi.string(),
  applicationArchivePath: Joi.string(),

  buildType: Joi.string().valid(...Object.values(BuildType)),
  username: Joi.string(),
  hooks: HooksSchema,
  ssh: SshSettingsSchema.optional(),
  outputs: JobOutputsSchema,

  experimental: Joi.object({
    prebuildCommand: Joi.string(),
    uploadSourceMaps: Joi.boolean(),
    uploadDebugSymbols: Joi.boolean(),
  }),
  expoBuildUrl: Joi.string().uri().optional(),
  githubTriggerOptions: Joi.object({
    autoSubmit: Joi.boolean().default(false),
    submitProfile: Joi.string(),
  }),
  loggerLevel: Joi.string().valid(...Object.values(LoggerLevel)),

  initiatingUserId: Joi.string().required(),
  appId: Joi.string().required(),

  environment: Joi.string(),

  workflowInterpolationContext: Joi.object().custom(workflowInterpolationContext =>
    StaticWorkflowInterpolationContextZ.optional().parse(workflowInterpolationContext)
  ),
});

const JobWithoutBuilderSchema = BaseJobSchema.concat(CustomBuildConfigSchema);

const JobWithBuilderSchema = BaseJobSchema.keys({
  ...BuilderJobForbiddenKeys,
  mode: Joi.string().valid(BuildMode.BUILD).default(BuildMode.BUILD),
  type: Joi.string().valid(Workflow.GENERIC).required(),
  builder: Joi.string().valid(Builder.GRADLE).required(),
  secrets: SecretsSchema.keys({ buildCredentials: Joi.forbidden() }).required(),
  builderEnvironment: BuilderEnvironmentSchema.keys({ env: EnvWithEmptyValuesSchema }),
  projectDirectory: Joi.string(),
  buildType: Joi.forbidden(),
  distribution: Joi.string().valid('store', 'internal').required(),
  credentials: Joi.string().valid('remote', 'none').required(),
  appIdentifier: Joi.when('credentials', {
    is: 'none',
    then: Joi.string(),
    otherwise: Joi.string().required(),
  }),
  keystoreName: Joi.when('credentials', {
    is: 'none',
    then: Joi.forbidden(),
    otherwise: Joi.string(),
  }),
  autoIncrement: Joi.boolean().required(),
});

export const JobSchema = Joi.object().when('.builder', {
  is: Joi.exist(),
  then: JobWithBuilderSchema,
  otherwise: JobWithoutBuilderSchema,
});
