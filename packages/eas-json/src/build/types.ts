import { Android, Cache, Ios, Platform } from '@expo/eas-build-job';

export enum CredentialsSource {
  LOCAL = 'local',
  REMOTE = 'remote',
}

export enum ResourceClass {
  DEFAULT = 'default',
  LARGE = 'large',
  /**
   * @deprecated use M_MEDIUM instead
   */
  M1_MEDIUM = 'm1-medium',
  MEDIUM = 'medium',
  M_MEDIUM = 'm-medium',
  /**
   * @deprecated use LARGE instead
   */
  M_LARGE = 'm-large',
}

export enum JobExpoTokenRole {
  RUNNER = 'runner',
  DEVELOPER = 'developer',
  RELEASE_MANAGER = 'release_manager',
}

export interface BuildProfilePermissions {
  account: {
    role: JobExpoTokenRole;
  };
}

export type DistributionType = 'store' | 'internal';

export type IosEnterpriseProvisioning = 'adhoc' | 'universal';

export type VersionAutoIncrement = boolean | 'version';
export type IosVersionAutoIncrement = VersionAutoIncrement | 'buildNumber';
export type AndroidVersionAutoIncrement = VersionAutoIncrement | 'versionCode';

export interface CommonBuildProfile {
  // builder
  resourceClass?: ResourceClass;

  // permissions of the EXPO_TOKEN used by the build
  permissions?: BuildProfilePermissions;

  // build environment
  env?: Record<string, string>;
  node?: string;
  corepack?: boolean;
  pnpm?: string;
  bun?: string;
  yarn?: string;
  /**
   * @deprecated
   */
  expoCli?: string;

  // credentials
  credentialsSource: CredentialsSource;
  distribution: DistributionType;

  // updates
  releaseChannel?: string;
  channel?: string;

  // build configuration
  developmentClient?: boolean;
  prebuildCommand?: string;

  // versions
  autoIncrement?: boolean;

  // artifacts
  buildArtifactPaths?: string[];
  uploadSourceMaps?: boolean;

  // cache
  cache?: Omit<Cache, 'clear'>;

  // custom build configuration
  config?: string;

  // credentials
  withoutCredentials?: boolean;

  environment?: string;
}

interface PlatformBuildProfile extends Omit<CommonBuildProfile, 'autoIncrement'> {
  // artifacts
  /**
   * @deprecated use applicationArchivePath
   */
  artifactPath?: string;
  applicationArchivePath?: string;
}

export interface AndroidBuildProfile extends PlatformBuildProfile {
  // build environment
  image?: Android.BuilderEnvironment['image'];
  ndk?: string;

  // build configuration
  gradleCommand?: string;
  buildType?: Android.BuildType.APK | Android.BuildType.APP_BUNDLE;

  // versions
  autoIncrement?: AndroidVersionAutoIncrement;

  keystoreName?: string;

  // artifacts
  uploadDebugSymbols?: boolean;
}

export interface IosBuildProfile extends PlatformBuildProfile {
  // build environment
  image?: Ios.BuilderEnvironment['image'];
  bundler?: string;
  fastlane?: string;
  cocoapods?: string;

  // credentials
  enterpriseProvisioning?: IosEnterpriseProvisioning;

  // build configuration
  simulator?: boolean;
  scheme?: string;
  buildConfiguration?: string;

  // versions
  autoIncrement?: IosVersionAutoIncrement;

  // artifacts
  uploadDebugSymbols?: boolean;
}

export type BuildProfile<TPlatform extends Platform = Platform> = TPlatform extends Platform.ANDROID
  ? AndroidBuildProfile
  : IosBuildProfile;

export interface EasJsonBuildProfile extends Partial<CommonBuildProfile> {
  extends?: string;
  [Platform.ANDROID]?: Partial<AndroidBuildProfile>;
  [Platform.IOS]?: Partial<IosBuildProfile>;
}
