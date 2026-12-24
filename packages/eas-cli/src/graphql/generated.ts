/**
 * This file was generated using GraphQL Codegen
 * Command: yarn generate-graphql-code
 * Run this during development for automatic type generation when editing GraphQL documents
 * For more info and docs, visit https://graphql-code-generator.com/
 */

export type Maybe<T> = T | null;
export type InputMaybe<T> = Maybe<T>;
export type Exact<T extends { [key: string]: unknown }> = { [K in keyof T]: T[K] };
export type MakeOptional<T, K extends keyof T> = Omit<T, K> & { [SubKey in K]?: Maybe<T[SubKey]> };
export type MakeMaybe<T, K extends keyof T> = Omit<T, K> & { [SubKey in K]: Maybe<T[SubKey]> };
export type MakeEmpty<T extends { [key: string]: unknown }, K extends keyof T> = { [_ in K]?: never };
export type Incremental<T> = T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never };
/** All built-in and custom scalars, mapped to their actual values */
export type Scalars = {
  ID: { input: string; output: string; }
  String: { input: string; output: string; }
  Boolean: { input: boolean; output: boolean; }
  Int: { input: number; output: number; }
  Float: { input: number; output: number; }
  ByteSize: { input: any; output: any; }
  DateTime: { input: any; output: any; }
  DevDomainName: { input: any; output: any; }
  EnvironmentVariableEnvironment: { input: any; output: any; }
  JSON: { input: any; output: any; }
  JSONObject: { input: any; output: any; }
  SubmissionAndroidTrack: { input: any; output: any; }
  WorkerDeploymentIdentifier: { input: any; output: any; }
  WorkerDeploymentRequestID: { input: any; output: any; }
};

export type AcceptUserInvitationResult = {
  __typename?: 'AcceptUserInvitationResult';
  success: Scalars['Boolean']['output'];
};

/** A method of authentication for an Actor */
export type AccessToken = {
  __typename?: 'AccessToken';
  createdAt: Scalars['DateTime']['output'];
  /** When the token stops authenticating. Null for a token that never expires. */
  expiresAt?: Maybe<Scalars['DateTime']['output']>;
  id: Scalars['ID']['output'];
  lastUsedAt?: Maybe<Scalars['DateTime']['output']>;
  note?: Maybe<Scalars['String']['output']>;
  owner: Actor;
  revokedAt?: Maybe<Scalars['DateTime']['output']>;
  /**
   * Scopes this token is restricted to. Null for a full token that authenticates as the owner
   * with all of their permissions.
   */
  scopes?: Maybe<Array<AccessTokenScope>>;
  updatedAt: Scalars['DateTime']['output'];
  visibleTokenPrefix: Scalars['String']['output'];
};

export type AccessTokenMutation = {
  __typename?: 'AccessTokenMutation';
  /** Create an AccessToken for an Actor */
  createAccessToken: CreateAccessTokenResponse;
  /** Delete an AccessToken */
  deleteAccessToken: DeleteAccessTokenResult;
  /**
   * Revoke the access token that authenticated this request. Requests authenticated with any other
   * credential, such as a session or a short-lived scoped token, are refused. The token's owner can
   * see it, reinstate it with setAccessTokenRevoked, or delete it.
   */
  revokeCurrentAccessToken: RevokeCurrentAccessTokenResult;
  /** Revoke an AccessToken */
  setAccessTokenRevoked: AccessToken;
};


export type AccessTokenMutation_CreateAccessTokenArgs = {
  createAccessTokenData: CreateAccessTokenInput;
};


export type AccessTokenMutation_DeleteAccessTokenArgs = {
  id: Scalars['ID']['input'];
};


export type AccessTokenMutation_SetAccessTokenRevokedArgs = {
  id: Scalars['ID']['input'];
  revoked?: InputMaybe<Scalars['Boolean']['input']>;
};

/** One scope narrowing an AccessToken below its owner's full access */
export type AccessTokenScope = {
  __typename?: 'AccessTokenScope';
  /** The account this scope applies to. Only present for ACCOUNT scopes. */
  accountID?: Maybe<Scalars['ID']['output']>;
  permissions: Array<Permission>;
  type: AccessTokenScopeType;
};

export type AccessTokenScopeInput = {
  /**
   * The account this scope applies to. Required for ACCOUNT scopes and must be omitted for
   * ALL_ACCOUNTS scopes.
   */
  accountID?: InputMaybe<Scalars['ID']['input']>;
  permissions: Array<Permission>;
  type: AccessTokenScopeType;
};

export enum AccessTokenScopeType {
  /** One account, named by accountID, narrowed to the scope's permissions. */
  Account = 'ACCOUNT',
  /**
   * Every account the token's owner has permissions on at request time, narrowed to the
   * scope's permissions.
   */
  AllAccounts = 'ALL_ACCOUNTS'
}

/** A GitHub App installation visible to a viewer, not necessarily linked yet. */
export type AccessibleGitHubAppInstallation = {
  __typename?: 'AccessibleGitHubAppInstallation';
  account: AccessibleGitHubAppInstallationAccount;
  installationIdentifier: Scalars['Int']['output'];
};

export type AccessibleGitHubAppInstallationAccount = {
  __typename?: 'AccessibleGitHubAppInstallationAccount';
  avatarUrl: Scalars['String']['output'];
  login: Scalars['String']['output'];
  type: GitHubAppInstallationAccountType;
};

export type AccessibleGitHubRepository = {
  __typename?: 'AccessibleGitHubRepository';
  id: Scalars['Int']['output'];
  name: Scalars['String']['output'];
  nodeId: Scalars['String']['output'];
  owner: AccessibleGitHubRepositoryOwner;
  private: Scalars['Boolean']['output'];
};

export type AccessibleGitHubRepositoryOwner = {
  __typename?: 'AccessibleGitHubRepositoryOwner';
  login: Scalars['String']['output'];
};

/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account = {
  __typename?: 'Account';
  /** Server account feature gate values for this account, optionally filtering by desired gates. */
  accountFeatureGates: Scalars['JSONObject']['output'];
  /** Coalesced project activity for all apps belonging to this account. */
  activityTimelineProjectActivities: Array<ActivityTimelineProjectActivity>;
  /** AI provider connections available to agent sandbox sessions. */
  agentProviderConnections: Array<AgentProviderConnection>;
  appCount: Scalars['Int']['output'];
  /** @deprecated Use appStoreConnectApiKeysPaginated */
  appStoreConnectApiKeys: Array<AppStoreConnectApiKey>;
  appStoreConnectApiKeysPaginated: AccountAppStoreConnectApiKeysConnection;
  appleAppIdentifiers: Array<AppleAppIdentifier>;
  appleDevicesPaginated: AccountAppleDevicesConnection;
  /** @deprecated Use appleDistributionCertificatesPaginated */
  appleDistributionCertificates: Array<AppleDistributionCertificate>;
  appleDistributionCertificatesPaginated: AccountAppleDistributionCertificatesConnection;
  /** @deprecated Use appleProvisioningProfilesPaginated */
  appleProvisioningProfiles: Array<AppleProvisioningProfile>;
  appleProvisioningProfilesPaginated: AccountAppleProvisioningProfilesConnection;
  /** @deprecated Use applePushKeysPaginated */
  applePushKeys: Array<ApplePushKey>;
  applePushKeysPaginated: AccountApplePushKeysConnection;
  /** @deprecated Use appleTeamsPaginated */
  appleTeams: Array<AppleTeam>;
  /** iOS credentials for account */
  appleTeamsPaginated: AccountAppleTeamsConnection;
  /**
   * Apps associated with this account
   * @deprecated Use appsPaginated
   */
  apps: Array<App>;
  /** Paginated list of apps associated with this account. By default sorted by name. Use filter to adjust the sorting order. */
  appsPaginated: AccountAppsConnection;
  /** Audit logs for account */
  auditLogsPaginated: AuditLogConnection;
  /** Billing information. Only visible to members with the ADMIN or OWNER role. */
  billing?: Maybe<Billing>;
  /**
   * Whether Expo manages this account's billing contract. When true, plans, add-ons,
   * subscriptions, and the Stripe billing portal cannot be changed or opened by the account.
   */
  billingManagedByExpo: Scalars['Boolean']['output'];
  billingPeriod: BillingPeriod;
  /**
   * Billing usage for the billing period containing the date, as computed by the billing
   * pipeline. Null when unavailable for this account or period.
   */
  billingPeriodUsage?: Maybe<AccountBillingPeriodUsage>;
  /** Builds and job runs that currently hold a concurrency slot (in progress or in queue). */
  concurrencyConsumers: Array<ConcurrencyConsumer>;
  /** Convex team connections for this account */
  convexTeamConnections: Array<ConvexTeamConnection>;
  createdAt: Scalars['DateTime']['output'];
  /**
   * Whether the account turned on credentials protection. When protection is on, reading,
   * creating, changing, or deleting build, submission, and push credentials needs the
   * PUBLISH_PROTECTED permission, in every project of the account.
   */
  credentialsProtectionEnabled: Scalars['Boolean']['output'];
  /** Simulator sessions for all apps associated with this account, sorted newest first. */
  deviceRunSessionsPaginated: AccountDeviceRunSessionsConnection;
  displayName?: Maybe<Scalars['String']['output']>;
  /** Environment secrets for an account */
  environmentSecrets: Array<EnvironmentSecret>;
  environmentVariableEnvironments: Array<Scalars['EnvironmentVariableEnvironment']['output']>;
  /**
   * Whether the account turned on environment variable protection. When protection is on,
   * reading, using, creating, changing, or deleting an environment variable whose environments are
   * exclusively production needs the PUBLISH_PROTECTED permission, whatever its visibility, in
   * every project of the account.
   */
  environmentVariableProtectionEnabled: Scalars['Boolean']['output'];
  /** Environment variables for an account */
  environmentVariables: Array<EnvironmentVariable>;
  /** Environment variables for an account with decrypted secret values */
  environmentVariablesIncludingSensitive: Array<EnvironmentVariableWithSecret>;
  /** GitHub App installations for an account */
  githubAppInstallations: Array<GitHubAppInstallation>;
  /** GitHub Enterprise app registration for an account */
  githubAppRegistration?: Maybe<GitHubAppRegistration>;
  /** @deprecated Use googleServiceAccountKeysPaginated */
  googleServiceAccountKeys: Array<GoogleServiceAccountKey>;
  /** Android credentials for account */
  googleServiceAccountKeysPaginated: AccountGoogleServiceAccountKeysConnection;
  id: Scalars['ID']['output'];
  isCurrent: Scalars['Boolean']['output'];
  isDisabled: Scalars['Boolean']['output'];
  /** Whether an Account plan falls into AppDevDomainName's free or paid tier */
  isFreeAppDevDomainTier: Scalars['Boolean']['output'];
  /** Whether this account has SSO enabled. Can be queried by all members. */
  isSSOEnabled: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  logRocketOrganization?: Maybe<LogRocketOrganization>;
  /** Aggregate statistics about account members. */
  memberStats: AccountMemberStats;
  /** Paginated list of members (actors) associated with this account and their permissions */
  membersPaginated: AccountMembersConnection;
  name: Scalars['String']['output'];
  /**
   * Whether EAS Observe ingestion is paused for this account. Accounts that have not configured
   * the setting are treated as false (ingestion enabled).
   */
  observeIngestionPaused: Scalars['Boolean']['output'];
  /** Offers set on this account */
  offers?: Maybe<Array<Offer>>;
  /** Onboarding milestone stats for this account */
  onboardingStats: AccountOnboardingStats;
  /**
   * Owning User of this account if personal account
   * @deprecated Deprecated in favor of ownerUserActor
   */
  owner?: Maybe<User>;
  /** Owning UserActor of this account if personal account */
  ownerUserActor?: Maybe<UserActor>;
  /**
   * Builds and job runs created in the last 24 hours that are waiting for a concurrency slot
   * (status NEW). They hold no slot yet.
   */
  pendingConcurrencyConsumers: Array<ConcurrencyConsumer>;
  pendingSentryInstallation?: Maybe<PendingSentryInstallation>;
  /** PostHog organization connection for this account */
  posthogOrganizationConnection?: Maybe<PostHogOrganizationConnection>;
  profileImageUrl: Scalars['String']['output'];
  pushSecurityEnabled: Scalars['Boolean']['output'];
  requireTwoFactor: Scalars['Boolean']['output'];
  sentryInstallation?: Maybe<SentryInstallation>;
  /**
   * Snacks associated with this account
   * @deprecated Use snacksPaginated
   */
  snacks: Array<Snack>;
  /** Paginated list of Snacks associated with this account, sorted by most recent activity. */
  snacksPaginated: AccountSnacksConnection;
  /** Allowed SSO providers for this account */
  ssoAllowedAuthProviders: Array<AuthProviderIdentifier>;
  /** SSO configuration for this account */
  ssoConfiguration?: Maybe<AccountSsoConfiguration>;
  /** Subscription info visible to members that have VIEWER role */
  subscription?: Maybe<SubscriptionDetails>;
  /** Supabase connection for this account */
  supabaseConnection?: Maybe<SupabaseConnection>;
  /** Coalesced project activity for an app using pagination */
  timelineActivity: TimelineActivityConnection;
  updatedAt: Scalars['DateTime']['output'];
  /** Account query object for querying EAS usage metrics */
  usageMetrics: AccountUsageMetrics;
  /** Pending user invitations for this account */
  userInvitations: Array<UserInvitation>;
  userSpecifiedAccountUsage?: Maybe<UserSpecifiedAccountUsage>;
  /**
   * Actors associated with this account and permissions they hold
   * @deprecated Deprecated in favor of membersPaginated and memberStats
   */
  users: Array<UserPermission>;
  /** Vexo account connection for this account */
  vexoAccountConnection?: Maybe<VexoAccountConnection>;
  /** Notification preferences of the viewer for this account */
  viewerNotificationPreferences: Array<NotificationPreferenceItem>;
  /**
   * Permission info for the viewer on this account
   * @deprecated Use viewerUserPermission2 instead
   */
  viewerUserPermission: UserPermission;
  /** Permission info for the viewer on this account, including their effective permissions */
  viewerUserPermission2: ViewerUserPermission;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AccountFeatureGatesArgs = {
  filter?: InputMaybe<Array<Scalars['String']['input']>>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_ActivityTimelineProjectActivitiesArgs = {
  createdBefore?: InputMaybe<Scalars['DateTime']['input']>;
  filterTypes?: InputMaybe<Array<ActivityTimelineProjectActivityType>>;
  limit: Scalars['Int']['input'];
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppStoreConnectApiKeysPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppleAppIdentifiersArgs = {
  bundleIdentifier?: InputMaybe<Scalars['String']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppleDevicesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppleDeviceFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppleDistributionCertificatesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppleProvisioningProfilesArgs = {
  appleAppIdentifierId?: InputMaybe<Scalars['ID']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppleProvisioningProfilesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_ApplePushKeysPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppleTeamsArgs = {
  appleTeamIdentifier?: InputMaybe<Scalars['String']['input']>;
  limit?: InputMaybe<Scalars['Int']['input']>;
  offset?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppleTeamsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppleTeamFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppsArgs = {
  includeUnpublished?: InputMaybe<Scalars['Boolean']['input']>;
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AppsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AccountAppsFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_AuditLogsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AuditLogFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_BillingPeriodArgs = {
  date: Scalars['DateTime']['input'];
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_BillingPeriodUsageArgs = {
  date: Scalars['DateTime']['input'];
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_ConcurrencyConsumersArgs = {
  limit?: Scalars['Int']['input'];
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_DeviceRunSessionsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AccountDeviceRunSessionFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_EnvironmentSecretsArgs = {
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
  filterNames?: InputMaybe<Array<Scalars['String']['input']>>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_EnvironmentVariableEnvironmentsArgs = {
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_EnvironmentVariablesArgs = {
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
  filterNames?: InputMaybe<Array<Scalars['String']['input']>>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_EnvironmentVariablesIncludingSensitiveArgs = {
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
  filterNames?: InputMaybe<Array<Scalars['String']['input']>>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_GoogleServiceAccountKeysPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_MembersPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AccountMembersFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  memberType?: InputMaybe<AccountMemberType>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_PendingConcurrencyConsumersArgs = {
  limit?: Scalars['Int']['input'];
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_SnacksArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_SnacksPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/**
 * An account is a container owning projects, credentials, billing and other organization
 * data and settings. Actors may own and be members of accounts.
 */
export type Account_TimelineActivityArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<TimelineActivityFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

export type AccountAppStoreConnectApiKeysConnection = {
  __typename?: 'AccountAppStoreConnectApiKeysConnection';
  edges: Array<AccountAppStoreConnectApiKeysEdge>;
  pageInfo: PageInfo;
};

export type AccountAppStoreConnectApiKeysEdge = {
  __typename?: 'AccountAppStoreConnectApiKeysEdge';
  cursor: Scalars['String']['output'];
  node: AppStoreConnectApiKey;
};

export type AccountAppleDevicesConnection = {
  __typename?: 'AccountAppleDevicesConnection';
  edges: Array<AccountAppleDevicesEdge>;
  pageInfo: PageInfo;
};

export type AccountAppleDevicesEdge = {
  __typename?: 'AccountAppleDevicesEdge';
  cursor: Scalars['String']['output'];
  node: AppleDevice;
};

export type AccountAppleDistributionCertificatesConnection = {
  __typename?: 'AccountAppleDistributionCertificatesConnection';
  edges: Array<AccountAppleDistributionCertificatesEdge>;
  pageInfo: PageInfo;
};

export type AccountAppleDistributionCertificatesEdge = {
  __typename?: 'AccountAppleDistributionCertificatesEdge';
  cursor: Scalars['String']['output'];
  node: AppleDistributionCertificate;
};

export type AccountAppleProvisioningProfilesConnection = {
  __typename?: 'AccountAppleProvisioningProfilesConnection';
  edges: Array<AccountAppleProvisioningProfilesEdge>;
  pageInfo: PageInfo;
};

export type AccountAppleProvisioningProfilesEdge = {
  __typename?: 'AccountAppleProvisioningProfilesEdge';
  cursor: Scalars['String']['output'];
  node: AppleProvisioningProfile;
};

export type AccountApplePushKeysConnection = {
  __typename?: 'AccountApplePushKeysConnection';
  edges: Array<AccountApplePushKeysEdge>;
  pageInfo: PageInfo;
};

export type AccountApplePushKeysEdge = {
  __typename?: 'AccountApplePushKeysEdge';
  cursor: Scalars['String']['output'];
  node: ApplePushKey;
};

export type AccountAppleTeamsConnection = {
  __typename?: 'AccountAppleTeamsConnection';
  edges: Array<AccountAppleTeamsEdge>;
  pageInfo: PageInfo;
};

export type AccountAppleTeamsEdge = {
  __typename?: 'AccountAppleTeamsEdge';
  cursor: Scalars['String']['output'];
  node: AppleTeam;
};

export type AccountAppsConnection = {
  __typename?: 'AccountAppsConnection';
  edges: Array<AccountAppsEdge>;
  pageInfo: PageInfo;
};

export type AccountAppsEdge = {
  __typename?: 'AccountAppsEdge';
  cursor: Scalars['String']['output'];
  node: App;
};

export type AccountAppsFilterInput = {
  searchTerm?: InputMaybe<Scalars['String']['input']>;
  sortByField: AccountAppsSortByField;
};

export enum AccountAppsSortByField {
  LatestActivityTime = 'LATEST_ACTIVITY_TIME',
  /**
   * Name prefers the display name but falls back to full_name with @account/
   * part stripped.
   */
  Name = 'NAME'
}

/**
 * Limits from the priced plan or the account's usage caps. Null means no limit to show: the plan
 * is unlimited, or nothing is free and every unit is charged.
 */
export type AccountBillingPeriodLimits = {
  __typename?: 'AccountBillingPeriodLimits';
  androidBuilds?: Maybe<Scalars['Int']['output']>;
  buildCreditCents?: Maybe<Scalars['Int']['output']>;
  iosBuilds?: Maybe<Scalars['Int']['output']>;
  lowerPriorityBuilds?: Maybe<Scalars['Int']['output']>;
  monthlyActiveUsers?: Maybe<Scalars['Float']['output']>;
  observeEvents?: Maybe<Scalars['Float']['output']>;
  updateBandwidthBytes?: Maybe<Scalars['Float']['output']>;
  uploadedBuilds?: Maybe<Scalars['Int']['output']>;
  workflowMinutes?: Maybe<Scalars['Float']['output']>;
};

export type AccountBillingPeriodMetricUsage = {
  __typename?: 'AccountBillingPeriodMetricUsage';
  costCents: Scalars['Int']['output'];
  /**
   * Whether the plan prices this metric, including units its free tier includes. Null when the
   * plan is unknown.
   */
  isPriced?: Maybe<Scalars['Boolean']['output']>;
  /** Pipeline metric key such as BUILD_IOS_LARGE. New keys can appear. */
  metricKey: Scalars['String']['output'];
  /** Units depend on the metric: a count, seconds or bytes. */
  quantity: Scalars['Float']['output'];
};

export type AccountBillingPeriodUsage = {
  __typename?: 'AccountBillingPeriodUsage';
  billingPeriodEnd: Scalars['DateTime']['output'];
  billingPeriodStart: Scalars['DateTime']['output'];
  limits: AccountBillingPeriodLimits;
  metrics: Array<AccountBillingPeriodMetricUsage>;
  planCode: Scalars['String']['output'];
  recurringCostCents: Scalars['Int']['output'];
  totalCostCents: Scalars['Int']['output'];
  /** When the pipeline last updated this usage. */
  updatedAt: Scalars['DateTime']['output'];
  usageCostAfterCreditCents: Scalars['Int']['output'];
  usageCostCents: Scalars['Int']['output'];
};

export type AccountDataInput = {
  displayName?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
  userSpecifiedAccountUsage?: InputMaybe<UserSpecifiedAccountUsage>;
};

export type AccountDeviceRunSessionFilterInput = {
  statuses?: InputMaybe<Array<DeviceRunSessionStatus>>;
};

export type AccountDeviceRunSessionsConnection = {
  __typename?: 'AccountDeviceRunSessionsConnection';
  edges: Array<AccountDeviceRunSessionsEdge>;
  pageInfo: PageInfo;
};

export type AccountDeviceRunSessionsEdge = {
  __typename?: 'AccountDeviceRunSessionsEdge';
  cursor: Scalars['String']['output'];
  node: DeviceRunSession;
};

export type AccountGoogleServiceAccountKeysConnection = {
  __typename?: 'AccountGoogleServiceAccountKeysConnection';
  edges: Array<AccountGoogleServiceAccountKeysEdge>;
  pageInfo: PageInfo;
};

export type AccountGoogleServiceAccountKeysEdge = {
  __typename?: 'AccountGoogleServiceAccountKeysEdge';
  cursor: Scalars['String']['output'];
  node: GoogleServiceAccountKey;
};

/** Aggregate statistics about account members */
export type AccountMemberStats = {
  __typename?: 'AccountMemberStats';
  /**
   * Whether all human members (Users only, not SSO) have 2FA enabled.
   * Also checks the implicit account owner for personal accounts.
   */
  allHave2FAEnabled: Scalars['Boolean']['output'];
  /** Count of human members (Users + SSOUsers) */
  humanCount: Scalars['Int']['output'];
  /** Count of members with OWN permission */
  ownerCount: Scalars['Int']['output'];
  /** Count of robot members */
  robotCount: Scalars['Int']['output'];
  /** Count of SSO users only */
  ssoUserCount: Scalars['Int']['output'];
  /** Total count of all members */
  totalCount: Scalars['Int']['output'];
};

/** Filter for account member types in membersPaginated query */
export enum AccountMemberType {
  /** All members (default) */
  All = 'ALL',
  /** Human members (Users + SSOUsers) */
  Human = 'HUMAN',
  /** Robot members only */
  Robot = 'ROBOT',
  /** SSO users only */
  SsoUser = 'SSO_USER'
}

export type AccountMembersConnection = {
  __typename?: 'AccountMembersConnection';
  edges: Array<AccountMembersEdge>;
  pageInfo: PageInfo;
};

export type AccountMembersEdge = {
  __typename?: 'AccountMembersEdge';
  cursor: Scalars['String']['output'];
  node: UserPermission;
};

export type AccountMembersFilterInput = {
  /** Filter by members containing all of the specified permissions. */
  exactPermissions?: InputMaybe<Array<Permission>>;
  /**
   * Filter members by 2FA status. Only regular users are returned when set, since SSO users
   * and robots don't have 2FA. Requires admin permission on the account.
   */
  isSecondFactorAuthenticationEnabled?: InputMaybe<Scalars['Boolean']['input']>;
  /** Case-insensitive substring match on username, email, and name */
  searchTerm?: InputMaybe<Scalars['String']['input']>;
};

export type AccountMutation = {
  __typename?: 'AccountMutation';
  /** Cancels all subscriptions immediately */
  cancelAllSubscriptionsImmediately: Account;
  /** Cancel scheduled subscription change */
  cancelScheduledSubscriptionChange: Account;
  /** Buys or revokes account's additional concurrencies, charging the account the appropriate amount if needed. */
  changeAdditionalConcurrenciesCount: Account;
  /** Upgrades or downgrades the active subscription to the newPlanIdentifier, which must be one of the EAS plans (i.e., Production or Enterprise). */
  changePlan: Account;
  /** Add specified account Permissions for Actor. Actor must already have at least one permission on the account. */
  grantActorPermissions: Account;
  /** Remove profile image for the account. Do nothing if there's no profile image associated. */
  removeProfileImage: Account;
  /** Rename this account and the primary user's username if this account is a personal account */
  rename: Account;
  /** Requests a refund for the specified charge by requesting a manual refund from support */
  requestRefund?: Maybe<Scalars['Boolean']['output']>;
  /** Revoke specified Permissions for Actor. Actor must already have at least one permission on the account. */
  revokeActorPermissions: Account;
  /**
   * Set whether credentials protection is on for this account. When it is on, reading, creating,
   * changing, or deleting build, submission, and push credentials needs the PUBLISH_PROTECTED
   * permission on the account, in every project of the account. Requires the ADMIN permission on
   * the account.
   */
  setCredentialsProtectionEnabled: Account;
  /** Set the display name for the account. Pass null to clear it and fall back to the account identifier. */
  setDisplayName: Account;
  /**
   * Set whether environment variable protection is on for this account. When it is on, reading,
   * using, creating, changing, or deleting an environment variable whose environments are
   * exclusively production needs the PUBLISH_PROTECTED permission on the account, whatever its
   * visibility, in every project of the account. Requires the ADMIN permission on the account.
   */
  setEnvironmentVariableProtectionEnabled: Account;
  /** Set whether EAS Observe ingestion is paused for this account. */
  setObserveIngestionPaused: Account;
  /** Require authorization to send push notifications for experiences owned by this account */
  setPushSecurityEnabled: Account;
  /**
   * Set whether two-factor authentication is required for this account. When enabled:
   *   - Existing members with 2FA cannot disable it
   *   - New members must enable 2FA before joining
   *   - Existing members without 2FA are not affected
   */
  setRequireTwoFactor: Account;
  /** Set the user specified account usage for the account. */
  setUserSpecifiedAccountUsage: Account;
};


export type AccountMutation_CancelAllSubscriptionsImmediatelyArgs = {
  accountID: Scalars['ID']['input'];
};


export type AccountMutation_CancelScheduledSubscriptionChangeArgs = {
  accountID: Scalars['ID']['input'];
};


export type AccountMutation_ChangeAdditionalConcurrenciesCountArgs = {
  accountID: Scalars['ID']['input'];
  newAdditionalConcurrenciesCount: Scalars['Int']['input'];
};


export type AccountMutation_ChangePlanArgs = {
  accountID: Scalars['ID']['input'];
  couponCode?: InputMaybe<Scalars['String']['input']>;
  newPlanIdentifier: Scalars['String']['input'];
};


export type AccountMutation_GrantActorPermissionsArgs = {
  accountID: Scalars['ID']['input'];
  actorID: Scalars['ID']['input'];
  permissions?: InputMaybe<Array<InputMaybe<Permission>>>;
};


export type AccountMutation_RemoveProfileImageArgs = {
  accountID: Scalars['ID']['input'];
};


export type AccountMutation_RenameArgs = {
  accountID: Scalars['ID']['input'];
  newName: Scalars['String']['input'];
};


export type AccountMutation_RequestRefundArgs = {
  accountID: Scalars['ID']['input'];
  chargeID: Scalars['ID']['input'];
  description?: InputMaybe<Scalars['String']['input']>;
  reason?: InputMaybe<Scalars['String']['input']>;
};


export type AccountMutation_RevokeActorPermissionsArgs = {
  accountID: Scalars['ID']['input'];
  actorID: Scalars['ID']['input'];
  permissions?: InputMaybe<Array<InputMaybe<Permission>>>;
};


export type AccountMutation_SetCredentialsProtectionEnabledArgs = {
  accountID: Scalars['ID']['input'];
  credentialsProtectionEnabled: Scalars['Boolean']['input'];
};


export type AccountMutation_SetDisplayNameArgs = {
  accountID: Scalars['ID']['input'];
  displayName?: InputMaybe<Scalars['String']['input']>;
};


export type AccountMutation_SetEnvironmentVariableProtectionEnabledArgs = {
  accountID: Scalars['ID']['input'];
  environmentVariableProtectionEnabled: Scalars['Boolean']['input'];
};


export type AccountMutation_SetObserveIngestionPausedArgs = {
  accountID: Scalars['ID']['input'];
  paused: Scalars['Boolean']['input'];
};


export type AccountMutation_SetPushSecurityEnabledArgs = {
  accountID: Scalars['ID']['input'];
  pushSecurityEnabled: Scalars['Boolean']['input'];
};


export type AccountMutation_SetRequireTwoFactorArgs = {
  accountID: Scalars['ID']['input'];
  requireTwoFactor: Scalars['Boolean']['input'];
};


export type AccountMutation_SetUserSpecifiedAccountUsageArgs = {
  accountID: Scalars['ID']['input'];
  userSpecifiedAccountUsage: UserSpecifiedAccountUsage;
};

/** Account-level notification preference */
export type AccountNotificationPreference = NotificationPreference & {
  __typename?: 'AccountNotificationPreference';
  account: Account;
  enabled: Scalars['Boolean']['output'];
  event: NotificationEvent;
  type: NotificationType;
};

export type AccountNotificationPreferenceInput = {
  accountId: Scalars['ID']['input'];
  enabled: Scalars['Boolean']['input'];
  event: NotificationEvent;
  type: NotificationType;
};

/** Onboarding milestone stats for an account */
export type AccountOnboardingStats = {
  __typename?: 'AccountOnboardingStats';
  firstBuildCompletedAt?: Maybe<Scalars['DateTime']['output']>;
  firstProjectCreatedAt?: Maybe<Scalars['DateTime']['output']>;
  firstSubmissionCompletedAt?: Maybe<Scalars['DateTime']['output']>;
  firstUpdateCreatedAt?: Maybe<Scalars['DateTime']['output']>;
  /** @deprecated Onboarding widget experiment removed */
  hasConfiguredUpdate: Scalars['Boolean']['output'];
  hasConfiguredWorkflow: Scalars['Boolean']['output'];
  /** @deprecated Onboarding widget experiment removed */
  hasTeamMembers: Scalars['Boolean']['output'];
};

export type AccountQuery = {
  __typename?: 'AccountQuery';
  /** Query an Account by ID */
  byId: Account;
  /** Query an Account by name */
  byName: Account;
};


export type AccountQuery_ByIdArgs = {
  accountId: Scalars['String']['input'];
};


export type AccountQuery_ByNameArgs = {
  accountName: Scalars['String']['input'];
};

/** Auth configuration data for an SSO account. */
export type AccountSsoConfiguration = {
  __typename?: 'AccountSSOConfiguration';
  authProtocol: AuthProtocolType;
  authProviderIdentifier: AuthProviderIdentifier;
  clientIdentifier: Scalars['String']['output'];
  clientSecret: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  issuer: Scalars['String']['output'];
  /**
   * The role that a user gets on the account when they join it through SSO. One of VIEW_ONLY or
   * RUNNER.
   */
  newMemberRole: Role;
  updatedAt: Scalars['DateTime']['output'];
};

export type AccountSsoConfigurationData = {
  authProtocol: AuthProtocolType;
  authProviderIdentifier: AuthProviderIdentifier;
  clientIdentifier: Scalars['String']['input'];
  clientSecret: Scalars['String']['input'];
  issuer: Scalars['String']['input'];
  /**
   * The role that a user gets on the account when they join it through SSO. One of VIEW_ONLY or
   * RUNNER. Defaults to VIEW_ONLY.
   */
  newMemberRole?: InputMaybe<Role>;
};

export type AccountSsoConfigurationMutation = {
  __typename?: 'AccountSSOConfigurationMutation';
  /** Create an AccountSSOConfiguration for an Account */
  createAccountSSOConfiguration: AccountSsoConfiguration;
  /** Delete an AccountSSOConfiguration */
  deleteAccountSSOConfiguration: DeleteAccountSsoConfigurationResult;
  /** Update an AccountSSOConfiguration */
  updateAccountSSOConfiguration: AccountSsoConfiguration;
  /** Update just the client secret of an AccountSSOConfiguration */
  updateAccountSSOConfigurationClientSecret: AccountSsoConfiguration;
  /**
   * Update the role that a user gets on the account when they join it through SSO. Members who
   * already joined keep their current role.
   */
  updateAccountSSOConfigurationNewMemberRole: AccountSsoConfiguration;
};


export type AccountSsoConfigurationMutation_CreateAccountSsoConfigurationArgs = {
  accountId: Scalars['ID']['input'];
  accountSSOConfigurationData: AccountSsoConfigurationData;
};


export type AccountSsoConfigurationMutation_DeleteAccountSsoConfigurationArgs = {
  id: Scalars['ID']['input'];
};


export type AccountSsoConfigurationMutation_UpdateAccountSsoConfigurationArgs = {
  accountSSOConfigurationData: AccountSsoConfigurationData;
  id: Scalars['ID']['input'];
};


export type AccountSsoConfigurationMutation_UpdateAccountSsoConfigurationClientSecretArgs = {
  clientSecret: Scalars['String']['input'];
  id: Scalars['ID']['input'];
};


export type AccountSsoConfigurationMutation_UpdateAccountSsoConfigurationNewMemberRoleArgs = {
  id: Scalars['ID']['input'];
  newMemberRole: Role;
};

/** Public auth configuration data for an SSO account. */
export type AccountSsoConfigurationPublicData = {
  __typename?: 'AccountSSOConfigurationPublicData';
  authProtocol: AuthProtocolType;
  authProviderIdentifier: AuthProviderIdentifier;
  authorizationUrl: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  issuer: Scalars['String']['output'];
};

export type AccountSsoConfigurationPublicDataQuery = {
  __typename?: 'AccountSSOConfigurationPublicDataQuery';
  /** Get AccountSSOConfiguration public data by account name */
  publicDataByAccountName: AccountSsoConfigurationPublicData;
};


export type AccountSsoConfigurationPublicDataQuery_PublicDataByAccountNameArgs = {
  accountName: Scalars['String']['input'];
};

export type AccountSnacksConnection = {
  __typename?: 'AccountSnacksConnection';
  edges: Array<AccountSnacksEdge>;
  pageInfo: PageInfo;
};

export type AccountSnacksEdge = {
  __typename?: 'AccountSnacksEdge';
  cursor: Scalars['String']['output'];
  node: Snack;
};

export enum AccountUploadSessionType {
  ProfileImageUpload = 'PROFILE_IMAGE_UPLOAD',
  WorkflowsProjectSources = 'WORKFLOWS_PROJECT_SOURCES'
}

export type AccountUsageEasBuildMetadata = {
  __typename?: 'AccountUsageEASBuildMetadata';
  billingResourceClass?: Maybe<EasBuildBillingResourceClass>;
  platform?: Maybe<AppPlatform>;
  waiverType?: Maybe<EasBuildWaiverType>;
};

export type AccountUsageMetadata = AccountUsageEasBuildMetadata;

export type AccountUsageMetric = {
  __typename?: 'AccountUsageMetric';
  id: Scalars['ID']['output'];
  metricType: UsageMetricType;
  serviceMetric: EasServiceMetric;
  timestamp: Scalars['DateTime']['output'];
  value: Scalars['Float']['output'];
};

export type AccountUsageMetrics = {
  __typename?: 'AccountUsageMetrics';
  byBillingPeriod: UsageMetricTotal;
  metricsForServiceMetric: Array<AccountUsageMetric>;
};


export type AccountUsageMetrics_ByBillingPeriodArgs = {
  date: Scalars['DateTime']['input'];
  service?: InputMaybe<EasService>;
};


export type AccountUsageMetrics_MetricsForServiceMetricArgs = {
  filterParams?: InputMaybe<Scalars['JSONObject']['input']>;
  granularity: UsageMetricsGranularity;
  serviceMetric: EasServiceMetric;
  timespan: UsageMetricsTimespan;
};

export type ActivityTimelineProjectActivity = {
  activityTimestamp: Scalars['DateTime']['output'];
  actor?: Maybe<Actor>;
  id: Scalars['ID']['output'];
};

export enum ActivityTimelineProjectActivityType {
  Build = 'BUILD',
  DeviceRunSession = 'DEVICE_RUN_SESSION',
  Submission = 'SUBMISSION',
  Update = 'UPDATE',
  Worker = 'WORKER',
  WorkflowRun = 'WORKFLOW_RUN'
}

/** A regular user, SSO user, or robot that can authenticate with Expo services and be a member of accounts. */
export type Actor = {
  /** Access Tokens belonging to this actor */
  accessTokens: Array<AccessToken>;
  /** Associated accounts */
  accounts: Array<Account>;
  created: Scalars['DateTime']['output'];
  /**
   * Lifetime of the credential that authenticated this request.
   * Only resolves for the viewer.
   */
  credentialLifetime: CredentialLifetime;
  /**
   * Best-effort human readable name for this actor for use in user interfaces during action attribution.
   * For example, when displaying a sentence indicating that actor X created a build or published an update.
   */
  displayName: Scalars['String']['output'];
  /** Experiments associated with this actor */
  experiments: Array<ActorExperiment>;
  /**
   * Server feature gate values for this actor, optionally filtering by desired gates.
   * Only resolves for the viewer.
   */
  featureGates: Scalars['JSONObject']['output'];
  firstName?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  isExpoAdmin: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
};


/** A regular user, SSO user, or robot that can authenticate with Expo services and be a member of accounts. */
export type Actor_FeatureGatesArgs = {
  filter?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type ActorExperiment = {
  __typename?: 'ActorExperiment';
  createdAt: Scalars['DateTime']['output'];
  enabled: Scalars['Boolean']['output'];
  experiment: Experiment;
  id: Scalars['ID']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type ActorExperimentMutation = {
  __typename?: 'ActorExperimentMutation';
  /** Create or update the value of a User Experiment */
  createOrUpdateActorExperiment: ActorExperiment;
};


export type ActorExperimentMutation_CreateOrUpdateActorExperimentArgs = {
  enabled: Scalars['Boolean']['input'];
  experiment: Experiment;
};

export type AddonDetails = {
  __typename?: 'AddonDetails';
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  nextInvoice?: Maybe<Scalars['DateTime']['output']>;
  planId: Scalars['String']['output'];
  quantity?: Maybe<Scalars['Int']['output']>;
  willCancel?: Maybe<Scalars['Boolean']['output']>;
};

export type AgentDeviceRunSessionRemoteConfig = {
  __typename?: 'AgentDeviceRunSessionRemoteConfig';
  agentDeviceRemoteSessionToken: Scalars['String']['output'];
  agentDeviceRemoteSessionUrl: Scalars['String']['output'];
  /**
   * Identifier of the app the worker installed and launched. Null when the session
   * launched no app or its worker predates the field.
   */
  applicationIdentifier?: Maybe<Scalars['String']['output']>;
  /**
   * Fingerprint of the reverse-tunnel server key for the client to pin. Null when
   * the session does not use local egress.
   */
  egressFingerprint?: Maybe<Scalars['String']['output']>;
  /**
   * Loopback port on the device host that the local egress client must serve
   * through the tunnel. Null when the session does not use local egress.
   */
  egressPort?: Maybe<Scalars['Int']['output']>;
  /**
   * Secret the local egress client presents to the reverse-tunnel endpoint. Null
   * when the session does not use local egress.
   */
  egressToken?: Maybe<Scalars['String']['output']>;
  /**
   * Reverse-tunnel endpoint the local egress client connects to. Null when the
   * session does not use local egress.
   */
  egressUrl?: Maybe<Scalars['String']['output']>;
  /** URL of the preview server, for reaching its API rather than its page. */
  previewApiUrl?: Maybe<Scalars['String']['output']>;
  /** Session token gating the web preview. Null when the preview runs ungated. */
  webPreviewToken?: Maybe<Scalars['String']['output']>;
  /**
   * URL of the web preview surface for the session. Null when a web preview is
   * not available for the session.
   */
  webPreviewUrl?: Maybe<Scalars['String']['output']>;
};

export enum AgentKind {
  ClaudeCode = 'CLAUDE_CODE',
  Codex = 'CODEX'
}

export enum AgentProvider {
  Anthropic = 'ANTHROPIC',
  Openai = 'OPENAI'
}

export type AgentProviderConnection = {
  __typename?: 'AgentProviderConnection';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  createdByActor?: Maybe<Actor>;
  expiresAt?: Maybe<Scalars['DateTime']['output']>;
  id: Scalars['ID']['output'];
  name?: Maybe<Scalars['String']['output']>;
  provider: AgentProvider;
  providerAccountEmail?: Maybe<Scalars['String']['output']>;
  providerAccountId?: Maybe<Scalars['String']['output']>;
  providerPlan?: Maybe<Scalars['String']['output']>;
  status: AgentProviderConnectionStatus;
  updatedAt: Scalars['DateTime']['output'];
};

export enum AgentProviderConnectionAuthorizationStatus {
  Expired = 'EXPIRED',
  Pending = 'PENDING',
  Succeeded = 'SUCCEEDED'
}

export type AgentProviderConnectionMutation = {
  __typename?: 'AgentProviderConnectionMutation';
  completeClaudeConnection: AgentProviderConnection;
  deleteAgentProviderConnection: AgentProviderConnection;
  pollCodexConnection: CodexConnectionPollResult;
  startClaudeConnection: ClaudeAuthorization;
  startCodexConnection: CodexDeviceAuthorization;
  updateAgentProviderConnection: AgentProviderConnection;
};


export type AgentProviderConnectionMutation_CompleteClaudeConnectionArgs = {
  input: CompleteClaudeConnectionInput;
};


export type AgentProviderConnectionMutation_DeleteAgentProviderConnectionArgs = {
  id: Scalars['ID']['input'];
};


export type AgentProviderConnectionMutation_PollCodexConnectionArgs = {
  requestId: Scalars['ID']['input'];
};


export type AgentProviderConnectionMutation_StartClaudeConnectionArgs = {
  input: StartClaudeConnectionInput;
};


export type AgentProviderConnectionMutation_StartCodexConnectionArgs = {
  accountId: Scalars['ID']['input'];
};


export type AgentProviderConnectionMutation_UpdateAgentProviderConnectionArgs = {
  id: Scalars['ID']['input'];
  input: UpdateAgentProviderConnectionInput;
};

export enum AgentProviderConnectionStatus {
  Invalid = 'INVALID',
  UnableToVerify = 'UNABLE_TO_VERIFY',
  Valid = 'VALID'
}

export type AgentRun = {
  __typename?: 'AgentRun';
  agentKind: AgentKind;
  artifactByName?: Maybe<SandboxArtifact>;
  artifacts: Array<SandboxArtifact>;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  maxDurationSeconds: Scalars['Int']['output'];
  prompt?: Maybe<Scalars['String']['output']>;
  sandboxes: Array<Sandbox>;
  turtleJobRun: JobRun;
  updatedAt: Scalars['DateTime']['output'];
};


export type AgentRun_ArtifactByNameArgs = {
  name: Scalars['String']['input'];
};

export type AgentRunConnection = {
  __typename?: 'AgentRunConnection';
  edges: Array<AgentRunEdge>;
  pageInfo: PageInfo;
};

export type AgentRunEdge = {
  __typename?: 'AgentRunEdge';
  cursor: Scalars['String']['output'];
  node: AgentRun;
};

export type AgentRunFilterInput = {
  agentKinds?: InputMaybe<Array<AgentKind>>;
  statuses?: InputMaybe<Array<JobRunStatus>>;
};

export type AgentRunQuery = {
  __typename?: 'AgentRunQuery';
  byId: AgentRun;
};


export type AgentRunQuery_ByIdArgs = {
  agentRunId: Scalars['ID']['input'];
};

export type AndroidAppBuildCredentials = {
  __typename?: 'AndroidAppBuildCredentials';
  androidKeystore?: Maybe<AndroidKeystore>;
  id: Scalars['ID']['output'];
  isDefault: Scalars['Boolean']['output'];
  isLegacy: Scalars['Boolean']['output'];
  name: Scalars['String']['output'];
};

/** @isDefault: if set, these build credentials will become the default for the Android app. All other build credentials will have their default status set to false. */
export type AndroidAppBuildCredentialsInput = {
  isDefault: Scalars['Boolean']['input'];
  keystoreId: Scalars['ID']['input'];
  name: Scalars['String']['input'];
};

export type AndroidAppBuildCredentialsMutation = {
  __typename?: 'AndroidAppBuildCredentialsMutation';
  /** Create a set of build credentials for an Android app */
  createAndroidAppBuildCredentials: AndroidAppBuildCredentials;
  /** delete a set of build credentials for an Android app */
  deleteAndroidAppBuildCredentials: DeleteAndroidAppBuildCredentialsResult;
  /** Set the build credentials to be the default for the Android app */
  setDefault: AndroidAppBuildCredentials;
  /** Set the keystore to be used for an Android app */
  setKeystore: AndroidAppBuildCredentials;
  /** Set the name of a set of build credentials to be used for an Android app */
  setName: AndroidAppBuildCredentials;
};


export type AndroidAppBuildCredentialsMutation_CreateAndroidAppBuildCredentialsArgs = {
  androidAppBuildCredentialsInput: AndroidAppBuildCredentialsInput;
  androidAppCredentialsId: Scalars['ID']['input'];
};


export type AndroidAppBuildCredentialsMutation_DeleteAndroidAppBuildCredentialsArgs = {
  id: Scalars['ID']['input'];
};


export type AndroidAppBuildCredentialsMutation_SetDefaultArgs = {
  id: Scalars['ID']['input'];
  isDefault: Scalars['Boolean']['input'];
};


export type AndroidAppBuildCredentialsMutation_SetKeystoreArgs = {
  id: Scalars['ID']['input'];
  keystoreId: Scalars['ID']['input'];
};


export type AndroidAppBuildCredentialsMutation_SetNameArgs = {
  id: Scalars['ID']['input'];
  name: Scalars['String']['input'];
};

export type AndroidAppCredentials = {
  __typename?: 'AndroidAppCredentials';
  /** @deprecated use androidAppBuildCredentialsList instead */
  androidAppBuildCredentialsArray: Array<AndroidAppBuildCredentials>;
  androidAppBuildCredentialsList: Array<AndroidAppBuildCredentials>;
  androidFcm?: Maybe<AndroidFcm>;
  app: App;
  applicationIdentifier?: Maybe<Scalars['String']['output']>;
  googleServiceAccountKeyForFcmV1?: Maybe<GoogleServiceAccountKey>;
  googleServiceAccountKeyForSubmissions?: Maybe<GoogleServiceAccountKey>;
  id: Scalars['ID']['output'];
  isLegacy: Scalars['Boolean']['output'];
};

export type AndroidAppCredentialsFilter = {
  applicationIdentifier?: InputMaybe<Scalars['String']['input']>;
  legacyOnly?: InputMaybe<Scalars['Boolean']['input']>;
};

export type AndroidAppCredentialsInput = {
  fcmId?: InputMaybe<Scalars['ID']['input']>;
  googleServiceAccountKeyForFcmV1Id?: InputMaybe<Scalars['ID']['input']>;
  googleServiceAccountKeyForSubmissionsId?: InputMaybe<Scalars['ID']['input']>;
};

export type AndroidAppCredentialsMutation = {
  __typename?: 'AndroidAppCredentialsMutation';
  /** Create a set of credentials for an Android app */
  createAndroidAppCredentials: AndroidAppCredentials;
  /**
   * Create a GoogleServiceAccountKeyEntity to store credential and
   * connect it with an edge from AndroidAppCredential
   */
  createFcmV1Credential: AndroidAppCredentials;
  /** Delete a set of credentials for an Android app */
  deleteAndroidAppCredentials: DeleteAndroidAppCredentialsResult;
  /** Set the FCM push key to be used in an Android app */
  setFcm: AndroidAppCredentials;
  /** Set the Google Service Account Key to be used for Firebase Cloud Messaging V1 */
  setGoogleServiceAccountKeyForFcmV1: AndroidAppCredentials;
  /** Set the Google Service Account Key to be used for submitting an Android app */
  setGoogleServiceAccountKeyForSubmissions: AndroidAppCredentials;
};


export type AndroidAppCredentialsMutation_CreateAndroidAppCredentialsArgs = {
  androidAppCredentialsInput: AndroidAppCredentialsInput;
  appId: Scalars['ID']['input'];
  applicationIdentifier: Scalars['String']['input'];
};


export type AndroidAppCredentialsMutation_CreateFcmV1CredentialArgs = {
  androidAppCredentialsId: Scalars['String']['input'];
  credential: Scalars['String']['input'];
};


export type AndroidAppCredentialsMutation_DeleteAndroidAppCredentialsArgs = {
  id: Scalars['ID']['input'];
};


export type AndroidAppCredentialsMutation_SetFcmArgs = {
  fcmId: Scalars['ID']['input'];
  id: Scalars['ID']['input'];
};


export type AndroidAppCredentialsMutation_SetGoogleServiceAccountKeyForFcmV1Args = {
  googleServiceAccountKeyId: Scalars['ID']['input'];
  id: Scalars['ID']['input'];
};


export type AndroidAppCredentialsMutation_SetGoogleServiceAccountKeyForSubmissionsArgs = {
  googleServiceAccountKeyId: Scalars['ID']['input'];
  id: Scalars['ID']['input'];
};

export enum AndroidBuildType {
  Apk = 'APK',
  AppBundle = 'APP_BUNDLE',
  /** @deprecated Use developmentClient option instead. */
  DevelopmentClient = 'DEVELOPMENT_CLIENT'
}

export type AndroidBuilderEnvironmentInput = {
  bun?: InputMaybe<Scalars['String']['input']>;
  corepack?: InputMaybe<Scalars['Boolean']['input']>;
  env?: InputMaybe<Scalars['JSONObject']['input']>;
  expoCli?: InputMaybe<Scalars['String']['input']>;
  image?: InputMaybe<Scalars['String']['input']>;
  ndk?: InputMaybe<Scalars['String']['input']>;
  node?: InputMaybe<Scalars['String']['input']>;
  pnpm?: InputMaybe<Scalars['String']['input']>;
  yarn?: InputMaybe<Scalars['String']['input']>;
};

export type AndroidDeviceRunSessionDevice = {
  __typename?: 'AndroidDeviceRunSessionDevice';
  /** Human-readable device name to show to users (e.g. "Pixel 9"). */
  displayName: Scalars['String']['output'];
  /** AVD hardware profile id accepted by android.deviceIdentifier (e.g. "pixel_9"). */
  identifier: Scalars['String']['output'];
  /** Whether a session starts this device when it requests no android.deviceIdentifier. */
  isDefault: Scalars['Boolean']['output'];
};

export type AndroidDeviceRunSessionProfiles = {
  __typename?: 'AndroidDeviceRunSessionProfiles';
  devices: Array<AndroidDeviceRunSessionDevice>;
};

export type AndroidFcm = {
  __typename?: 'AndroidFcm';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  /**
   * Legacy FCM: returns the Cloud Messaging token, parses to a String
   * FCM v1: returns the Service Account Key file, parses to an Object
   */
  credential: Scalars['JSON']['output'];
  id: Scalars['ID']['output'];
  snippet: FcmSnippet;
  updatedAt: Scalars['DateTime']['output'];
  version: AndroidFcmVersion;
};

export type AndroidFcmInput = {
  credential: Scalars['String']['input'];
  version: AndroidFcmVersion;
};

export type AndroidFcmMutation = {
  __typename?: 'AndroidFcmMutation';
  /**
   * Create an FCM V0/Legacy credential
   * @deprecated FCM Legacy credentials are no longer supported by Google. Use createFcmV1Credential instead.
   */
  createAndroidFcm: AndroidFcm;
  /** Delete an FCM V0/Legacy credential */
  deleteAndroidFcm: DeleteAndroidFcmResult;
};


export type AndroidFcmMutation_CreateAndroidFcmArgs = {
  accountId: Scalars['ID']['input'];
  androidFcmInput: AndroidFcmInput;
};


export type AndroidFcmMutation_DeleteAndroidFcmArgs = {
  id: Scalars['ID']['input'];
};

export enum AndroidFcmVersion {
  Legacy = 'LEGACY',
  V1 = 'V1'
}

export type AndroidJobBuildCredentialsInput = {
  keystore: AndroidJobKeystoreInput;
};

export type AndroidJobInput = {
  applicationArchivePath?: InputMaybe<Scalars['String']['input']>;
  /** @deprecated */
  artifactPath?: InputMaybe<Scalars['String']['input']>;
  buildArtifactPaths?: InputMaybe<Array<Scalars['String']['input']>>;
  buildProfile?: InputMaybe<Scalars['String']['input']>;
  buildType?: InputMaybe<AndroidBuildType>;
  builderEnvironment?: InputMaybe<AndroidBuilderEnvironmentInput>;
  cache?: InputMaybe<BuildCacheInput>;
  customBuildConfig?: InputMaybe<CustomBuildConfigInput>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  experimental?: InputMaybe<Scalars['JSONObject']['input']>;
  gradleCommand?: InputMaybe<Scalars['String']['input']>;
  loggerLevel?: InputMaybe<WorkerLoggerLevel>;
  mode?: InputMaybe<BuildMode>;
  projectArchive: ProjectArchiveSourceInput;
  projectRootDirectory: Scalars['String']['input'];
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  secrets?: InputMaybe<AndroidJobSecretsInput>;
  triggeredBy?: InputMaybe<BuildTrigger>;
  type: BuildWorkflow;
  updates?: InputMaybe<BuildUpdatesInput>;
  username?: InputMaybe<Scalars['String']['input']>;
  version?: InputMaybe<AndroidJobVersionInput>;
};

export type AndroidJobKeystoreInput = {
  dataBase64: Scalars['String']['input'];
  keyAlias: Scalars['String']['input'];
  keyPassword?: InputMaybe<Scalars['String']['input']>;
  keystorePassword: Scalars['String']['input'];
};

export type AndroidJobOverridesInput = {
  applicationArchivePath?: InputMaybe<Scalars['String']['input']>;
  /** @deprecated */
  artifactPath?: InputMaybe<Scalars['String']['input']>;
  buildArtifactPaths?: InputMaybe<Array<Scalars['String']['input']>>;
  buildProfile?: InputMaybe<Scalars['String']['input']>;
  buildType?: InputMaybe<AndroidBuildType>;
  builderEnvironment?: InputMaybe<AndroidBuilderEnvironmentInput>;
  cache?: InputMaybe<BuildCacheInput>;
  customBuildConfig?: InputMaybe<CustomBuildConfigInput>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  experimental?: InputMaybe<Scalars['JSONObject']['input']>;
  gradleCommand?: InputMaybe<Scalars['String']['input']>;
  loggerLevel?: InputMaybe<WorkerLoggerLevel>;
  mode?: InputMaybe<BuildMode>;
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  secrets?: InputMaybe<AndroidJobSecretsInput>;
  updates?: InputMaybe<BuildUpdatesInput>;
  username?: InputMaybe<Scalars['String']['input']>;
  version?: InputMaybe<AndroidJobVersionInput>;
};

export type AndroidJobSecretsInput = {
  buildCredentials?: InputMaybe<AndroidJobBuildCredentialsInput>;
};

export type AndroidJobVersionInput = {
  versionCode: Scalars['String']['input'];
};

export type AndroidKeystore = {
  __typename?: 'AndroidKeystore';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  keyAlias: Scalars['String']['output'];
  keyPassword?: Maybe<Scalars['String']['output']>;
  keystore: Scalars['String']['output'];
  keystorePassword: Scalars['String']['output'];
  md5CertificateFingerprint?: Maybe<Scalars['String']['output']>;
  sha1CertificateFingerprint?: Maybe<Scalars['String']['output']>;
  sha256CertificateFingerprint?: Maybe<Scalars['String']['output']>;
  type: AndroidKeystoreType;
  updatedAt: Scalars['DateTime']['output'];
};

export type AndroidKeystoreInput = {
  base64EncodedKeystore: Scalars['String']['input'];
  keyAlias: Scalars['String']['input'];
  keyPassword?: InputMaybe<Scalars['String']['input']>;
  keystorePassword: Scalars['String']['input'];
};

export type AndroidKeystoreMutation = {
  __typename?: 'AndroidKeystoreMutation';
  /** Create a Keystore */
  createAndroidKeystore?: Maybe<AndroidKeystore>;
  /** Delete a Keystore */
  deleteAndroidKeystore: DeleteAndroidKeystoreResult;
};


export type AndroidKeystoreMutation_CreateAndroidKeystoreArgs = {
  accountId: Scalars['ID']['input'];
  androidKeystoreInput: AndroidKeystoreInput;
};


export type AndroidKeystoreMutation_DeleteAndroidKeystoreArgs = {
  id: Scalars['ID']['input'];
};

export enum AndroidKeystoreType {
  Jks = 'JKS',
  Pkcs12 = 'PKCS12',
  Unknown = 'UNKNOWN'
}

export type AndroidSubmissionConfig = {
  __typename?: 'AndroidSubmissionConfig';
  /** @deprecated applicationIdentifier is deprecated and will be auto-detected on submit */
  applicationIdentifier?: Maybe<Scalars['String']['output']>;
  releaseStatus?: Maybe<SubmissionAndroidReleaseStatus>;
  rollout?: Maybe<Scalars['Float']['output']>;
  track: Scalars['String']['output'];
};

export type AndroidSubmissionConfigInput = {
  applicationIdentifier?: InputMaybe<Scalars['String']['input']>;
  changelog?: InputMaybe<Scalars['String']['input']>;
  changesNotSentForReview?: InputMaybe<Scalars['Boolean']['input']>;
  googleServiceAccountKeyId?: InputMaybe<Scalars['String']['input']>;
  googleServiceAccountKeyJson?: InputMaybe<Scalars['String']['input']>;
  isVerboseFastlaneEnabled?: InputMaybe<Scalars['Boolean']['input']>;
  releaseStatus?: InputMaybe<SubmissionAndroidReleaseStatus>;
  rollout?: InputMaybe<Scalars['Float']['input']>;
  track: Scalars['SubmissionAndroidTrack']['input'];
};

/** Represents an Exponent App (or Experience in legacy terms) */
export type App = Project & {
  __typename?: 'App';
  /** Coalesced project activity for an app */
  activityTimelineProjectActivities: Array<ActivityTimelineProjectActivity>;
  /** Agent runs for this project, newest first. Empty filters include all runs. */
  agentRunsPaginated: AgentRunConnection;
  /** Android app credentials for the project */
  androidAppCredentials: Array<AndroidAppCredentials>;
  appStoreConnectApp?: Maybe<AppStoreConnectApp>;
  /** Connection status for this project's App Store Connect-triggered workflows. */
  appStoreConnectWorkflowConnectionStatus: AppStoreConnectWorkflowConnectionStatus;
  assetLimitPerUpdateGroup: Scalars['Int']['output'];
  branchesPaginated: AppBranchesConnection;
  buildProfiles: Array<Scalars['String']['output']>;
  /** (EAS Build) Builds associated with this app */
  builds: Array<Build>;
  buildsPaginated: AppBuildsConnection;
  channelsPaginated: AppChannelsConnection;
  convexProject?: Maybe<ConvexProject>;
  deployment?: Maybe<Deployment>;
  /** Deployments associated with this app */
  deployments: DeploymentsConnection;
  /** @deprecated Classic updates have been deprecated. */
  description: Scalars['String']['output'];
  devDomainName?: Maybe<AppDevDomainName>;
  /** Every tag used by this app's device run sessions, sorted alphabetically. */
  deviceRunSessionTags: Array<Scalars['String']['output']>;
  deviceRunSessionsPaginated: AppDeviceRunSessionsConnection;
  embeddedUpdatesPaginated: AppEmbeddedUpdatesConnection;
  /** Environment secrets for an app */
  environmentSecrets: Array<EnvironmentSecret>;
  environmentVariableEnvironments: Array<Scalars['EnvironmentVariableEnvironment']['output']>;
  /** Environment variables for an app */
  environmentVariables: Array<EnvironmentVariable>;
  /** Environment variables for an app with decrypted secret values */
  environmentVariablesIncludingSensitive: Array<EnvironmentVariableWithSecret>;
  fingerprintsPaginated: AppFingerprintsConnection;
  fullName: Scalars['String']['output'];
  githubBuildTriggers: Array<GitHubBuildTrigger>;
  githubJobRunTriggers: Array<GitHubJobRunTrigger>;
  githubRepository?: Maybe<GitHubRepository>;
  githubRepositorySettings?: Maybe<GitHubRepositorySettings>;
  /**
   * Info about the icon specified in the most recent classic update manifest
   * @deprecated Classic updates have been deprecated.
   */
  icon?: Maybe<AppIcon>;
  /** @deprecated No longer supported */
  iconUrl?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  /** App query field for querying EAS Insights about this app */
  insights: AppInsights;
  internalDistributionBuildPrivacy: AppInternalDistributionBuildPrivacy;
  /** iOS app credentials for the project */
  iosAppCredentials: Array<IosAppCredentials>;
  /** Whether this app qualifies for the observe-notification-lapsed-paid experiment */
  isEligibleForObserveLapsedPaidNotification: Scalars['Boolean']['output'];
  /**
   * Tells you if the project can show the Observe promotional notification. This field is part of
   * the observe-notification experiment.
   * @deprecated This field is deprecated from its first release. It supplies data for the observe-notification promotion on the project page. It will be removed when the promotion ends. Do not rely on it.
   */
  isEligibleForObserveNotice: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  /** Time of the last user activity (update, branch, submission). */
  latestActivity: Scalars['DateTime']['output'];
  latestAppVersionByPlatformAndApplicationIdentifier?: Maybe<AppVersion>;
  logRocketProject?: Maybe<LogRocketProject>;
  name: Scalars['String']['output'];
  observe: AppObserve;
  /**
   * Whether EAS Observe ingestion is paused for this app. Apps that have not configured the setting
   * are treated as false (ingestion enabled). An account-level pause takes precedence.
   */
  observeIngestionPaused: Scalars['Boolean']['output'];
  ownerAccount: Account;
  /** @deprecated No longer supported */
  packageName: Scalars['String']['output'];
  posthogProject?: Maybe<PostHogProject>;
  /** @deprecated No longer supported */
  privacy: Scalars['String']['output'];
  profileImageUrl?: Maybe<Scalars['String']['output']>;
  /**
   * Whether there have been any classic update publishes
   * @deprecated Classic updates have been deprecated.
   */
  published: Scalars['Boolean']['output'];
  /** App query field for querying details about an app's push notifications */
  pushNotifications: AppPushNotifications;
  pushSecurityEnabled: Scalars['Boolean']['output'];
  resourceClassExperiment?: Maybe<ResourceClassExperiment>;
  /** Runtimes associated with this app */
  runtimes: RuntimesConnection;
  scopeKey: Scalars['String']['output'];
  /**
   * SDK version of the latest classic update publish, 0.0.0 otherwise
   * @deprecated Classic updates have been deprecated.
   */
  sdkVersion: Scalars['String']['output'];
  sentryProject?: Maybe<SentryProject>;
  /** Connection status for this project's Sentry-triggered workflows. */
  sentryWorkflowConnectionStatus: SentryWorkflowConnectionStatus;
  slug: Scalars['String']['output'];
  /** null until the app deployed on Snapback hosting at least once */
  snapbackHosting?: Maybe<SnapbackHosting>;
  /** EAS Submissions associated with this app */
  submissions: Array<Submission>;
  submissionsPaginated: AppSubmissionsConnection;
  suggestedDevDomainName: Scalars['String']['output'];
  supabaseProject?: Maybe<SupabaseProject>;
  /** Coalesced project activity for an app using pagination */
  timelineActivity: TimelineActivityConnection;
  turtleBrownfieldArtifactsPaginated: BrownfieldArtifactsConnection;
  /** get an EAS branch owned by the app by name */
  updateBranchByName?: Maybe<UpdateBranch>;
  /** EAS branches owned by an app */
  updateBranches: Array<UpdateBranch>;
  /** get an EAS channel owned by the app by name */
  updateChannelByName?: Maybe<UpdateChannel>;
  /** EAS channels owned by an app */
  updateChannels: Array<UpdateChannel>;
  /** EAS updates owned by an app grouped by update group */
  updateGroups: Array<Array<Update>>;
  /**
   * Time of last classic update publish
   * @deprecated Classic updates have been deprecated.
   */
  updated: Scalars['DateTime']['output'];
  /** EAS updates owned by an app */
  updates: Array<Update>;
  updatesPaginated: AppUpdatesConnection;
  updatesTimeline: UpdatesTimelineConnection;
  /** Project query object for querying EAS usage metrics */
  usageMetrics: AppUsageMetrics;
  /** @deprecated Use ownerAccount.name instead */
  username: Scalars['String']['output'];
  vexoApp?: Maybe<VexoApp>;
  /** Notification preferences of the viewer for this app */
  viewerNotificationPreferences: Array<NotificationPreferenceItem>;
  /** Webhooks for an app */
  webhooks: Array<Webhook>;
  workerCustomDomain?: Maybe<WorkerCustomDomain>;
  workerDeployment?: Maybe<WorkerDeployment>;
  workerDeploymentAlias?: Maybe<WorkerDeploymentAlias>;
  workerDeploymentAliases: WorkerDeploymentAliasesConnection;
  workerDeployments: WorkerDeploymentsConnection;
  workerDeploymentsCrash: WorkerDeploymentCrashEdge;
  workerDeploymentsCrashes?: Maybe<WorkerDeploymentCrashes>;
  workerDeploymentsRequest: WorkerDeploymentRequestEdge;
  workerDeploymentsRequests?: Maybe<WorkerDeploymentRequests>;
  /** Caches associated with this app, ordered by last access time (most recent first). */
  workflowCachesPaginated: AppWorkflowCachesConnection;
  /** Per-type caching configuration for this app. */
  workflowCachingConfig: WorkflowCachingConfig;
  workflowDeviceTestCaseHistory: WorkflowDeviceTestCaseHistory;
  workflowDeviceTestCaseInsights: WorkflowDeviceTestCaseInsights;
  workflowRunGitBranchesPaginated: AppWorkflowRunGitBranchesConnection;
  workflowRunsPaginated: AppWorkflowRunsConnection;
  workflows: Array<Workflow>;
  workflowsInsights: AppWorkflowsInsights;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_ActivityTimelineProjectActivitiesArgs = {
  createdBefore?: InputMaybe<Scalars['DateTime']['input']>;
  filterChannels?: InputMaybe<Array<Scalars['String']['input']>>;
  filterPlatforms?: InputMaybe<Array<AppPlatform>>;
  filterTypes?: InputMaybe<Array<ActivityTimelineProjectActivityType>>;
  limit: Scalars['Int']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_AgentRunsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AgentRunFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_AndroidAppCredentialsArgs = {
  filter?: InputMaybe<AndroidAppCredentialsFilter>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_BranchesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<BranchFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_BuildsArgs = {
  filter?: InputMaybe<BuildFilter>;
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
  platform?: InputMaybe<AppPlatform>;
  status?: InputMaybe<BuildStatus>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_BuildsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<BuildFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_ChannelsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<ChannelFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_DeploymentArgs = {
  channel: Scalars['String']['input'];
  runtimeVersion: Scalars['String']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_DeploymentsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<DeploymentFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_DeviceRunSessionsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<DeviceRunSessionFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_EmbeddedUpdatesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<EmbeddedUpdateFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_EnvironmentSecretsArgs = {
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
  filterNames?: InputMaybe<Array<Scalars['String']['input']>>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_EnvironmentVariableEnvironmentsArgs = {
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_EnvironmentVariablesArgs = {
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
  filterNames?: InputMaybe<Array<Scalars['String']['input']>>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_EnvironmentVariablesIncludingSensitiveArgs = {
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  excludeProductionOnly?: InputMaybe<Scalars['Boolean']['input']>;
  filterNames?: InputMaybe<Array<Scalars['String']['input']>>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_FingerprintsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<FingerprintFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_IosAppCredentialsArgs = {
  filter?: InputMaybe<IosAppCredentialsFilter>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_LatestAppVersionByPlatformAndApplicationIdentifierArgs = {
  applicationIdentifier: Scalars['String']['input'];
  platform: AppPlatform;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_ProfileImageUrlArgs = {
  width?: InputMaybe<AppProfileImageWidth>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_RuntimesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<RuntimeFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_SubmissionsArgs = {
  filter: SubmissionFilter;
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_SubmissionsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_TimelineActivityArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<TimelineActivityFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_TurtleBrownfieldArtifactsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<BrownfieldArtifactFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdateBranchByNameArgs = {
  name: Scalars['String']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdateBranchesArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdateChannelByNameArgs = {
  name: Scalars['String']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdateChannelsArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdateGroupsArgs = {
  filter?: InputMaybe<UpdatesFilter>;
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdatesArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdatesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<UpdateFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_UpdatesTimelineArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<UpdatesTimelineFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WebhooksArgs = {
  filter?: InputMaybe<WebhookFilter>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentArgs = {
  deploymentIdentifier: Scalars['WorkerDeploymentIdentifier']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentAliasArgs = {
  aliasName?: InputMaybe<Scalars['WorkerDeploymentIdentifier']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentAliasesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentsCrashArgs = {
  crashKey: Scalars['ID']['input'];
  sampleFor?: InputMaybe<CrashSampleFor>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentsCrashesArgs = {
  filters?: InputMaybe<CrashesFilters>;
  timespan: DatasetTimespan;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentsRequestArgs = {
  requestKey: Scalars['ID']['input'];
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkerDeploymentsRequestsArgs = {
  filters?: InputMaybe<RequestsFilters>;
  timespan: DatasetTimespan;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkflowCachesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkflowDeviceTestCaseHistoryArgs = {
  filters?: InputMaybe<WorkflowDeviceTestCaseHistoryFiltersInput>;
  path: Scalars['String']['input'];
  timespan: WorkflowDeviceTestCaseInsightsTimespanInput;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkflowDeviceTestCaseInsightsArgs = {
  filters?: InputMaybe<WorkflowDeviceTestCaseInsightsFiltersInput>;
  timespan: WorkflowDeviceTestCaseInsightsTimespanInput;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkflowRunGitBranchesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<WorkflowRunGitBranchFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkflowRunsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppWorkflowRunFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents an Exponent App (or Experience in legacy terms) */
export type App_WorkflowsArgs = {
  filter?: InputMaybe<AppWorkflowFilterInput>;
};

export type AppBranchEdge = {
  __typename?: 'AppBranchEdge';
  cursor: Scalars['String']['output'];
  node: UpdateBranch;
};

export type AppBranchesConnection = {
  __typename?: 'AppBranchesConnection';
  edges: Array<AppBranchEdge>;
  pageInfo: PageInfo;
};

export type AppBuildEdge = {
  __typename?: 'AppBuildEdge';
  cursor: Scalars['String']['output'];
  node: BuildOrBuildJob;
};

export type AppBuildsConnection = {
  __typename?: 'AppBuildsConnection';
  edges: Array<AppBuildEdge>;
  pageInfo: PageInfo;
};

export type AppChannelEdge = {
  __typename?: 'AppChannelEdge';
  cursor: Scalars['String']['output'];
  node: UpdateChannel;
};

export type AppChannelsConnection = {
  __typename?: 'AppChannelsConnection';
  edges: Array<AppChannelEdge>;
  pageInfo: PageInfo;
};

export type AppDataInput = {
  id: Scalars['ID']['input'];
  internalDistributionBuildPrivacy?: InputMaybe<AppInternalDistributionBuildPrivacy>;
  privacy?: InputMaybe<Scalars['String']['input']>;
};

export type AppDebugSymbol = {
  __typename?: 'AppDebugSymbol';
  arch: Scalars['String']['output'];
  binaryName: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  debugId: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  sizeBytes: Scalars['ByteSize']['output'];
};

export type AppDebugSymbolsUpload = {
  __typename?: 'AppDebugSymbolsUpload';
  app: App;
  build?: Maybe<Build>;
  createdAt: Scalars['DateTime']['output'];
  debugSymbols: Array<AppDebugSymbol>;
  errorMessage?: Maybe<Scalars['String']['output']>;
  filename: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  sizeBytes: Scalars['ByteSize']['output'];
  source: AppDebugSymbolsUploadSource;
  status: AppDebugSymbolsUploadStatus;
  /** Null until processing finishes. */
  symbolCount?: Maybe<Scalars['Int']['output']>;
  updatedAt: Scalars['DateTime']['output'];
  uploadedBy?: Maybe<Actor>;
};

export enum AppDebugSymbolsUploadSource {
  Dashboard = 'DASHBOARD',
  EasBuild = 'EAS_BUILD'
}

export enum AppDebugSymbolsUploadStatus {
  Failed = 'FAILED',
  Pending = 'PENDING',
  Processed = 'PROCESSED',
  Processing = 'PROCESSING'
}

export type AppDevDomainName = {
  __typename?: 'AppDevDomainName';
  app?: Maybe<App>;
  id: Scalars['ID']['output'];
  name: Scalars['DevDomainName']['output'];
};

export type AppDevDomainNameMutation = {
  __typename?: 'AppDevDomainNameMutation';
  /** Creates a DevDomainName assigning it to an app */
  assignDevDomainName: AppDevDomainName;
  /** Updates a DevDomainName for a given app */
  changeDevDomainName: AppDevDomainName;
};


export type AppDevDomainNameMutation_AssignDevDomainNameArgs = {
  appId: Scalars['ID']['input'];
  name: Scalars['DevDomainName']['input'];
};


export type AppDevDomainNameMutation_ChangeDevDomainNameArgs = {
  appId: Scalars['ID']['input'];
  name: Scalars['DevDomainName']['input'];
};

export type AppDeviceRunSessionEdge = {
  __typename?: 'AppDeviceRunSessionEdge';
  cursor: Scalars['String']['output'];
  node: DeviceRunSession;
};

export type AppDeviceRunSessionsConnection = {
  __typename?: 'AppDeviceRunSessionsConnection';
  edges: Array<AppDeviceRunSessionEdge>;
  pageInfo: PageInfo;
};

export type AppEmbeddedUpdateEdge = {
  __typename?: 'AppEmbeddedUpdateEdge';
  cursor: Scalars['String']['output'];
  node: EmbeddedUpdate;
};

export type AppEmbeddedUpdatesConnection = {
  __typename?: 'AppEmbeddedUpdatesConnection';
  edges: Array<AppEmbeddedUpdateEdge>;
  pageInfo: PageInfo;
};

export type AppFingerprintEdge = {
  __typename?: 'AppFingerprintEdge';
  cursor: Scalars['String']['output'];
  node: Fingerprint;
};

export type AppFingerprintsConnection = {
  __typename?: 'AppFingerprintsConnection';
  edges: Array<AppFingerprintEdge>;
  pageInfo: PageInfo;
};

export type AppIcon = {
  __typename?: 'AppIcon';
  originalUrl: Scalars['String']['output'];
  primaryColor?: Maybe<Scalars['String']['output']>;
  url: Scalars['String']['output'];
};

export type AppInfoInput = {
  displayName?: InputMaybe<Scalars['String']['input']>;
};

export type AppInput = {
  accountId: Scalars['ID']['input'];
  appInfo?: InputMaybe<AppInfoInput>;
  projectName: Scalars['String']['input'];
};

export type AppInsights = {
  __typename?: 'AppInsights';
  hasEventsFromExpoInsightsClientModule: Scalars['Boolean']['output'];
  totalUniqueUsers?: Maybe<Scalars['Int']['output']>;
  uniqueUsersByAppVersionOverTime: UniqueUsersOverTimeData;
  uniqueUsersByPlatformOverTime: UniqueUsersOverTimeData;
};


export type AppInsights_TotalUniqueUsersArgs = {
  timespan: InsightsTimespan;
};


export type AppInsights_UniqueUsersByAppVersionOverTimeArgs = {
  timespan: InsightsTimespan;
};


export type AppInsights_UniqueUsersByPlatformOverTimeArgs = {
  timespan: InsightsTimespan;
};

export enum AppInternalDistributionBuildPrivacy {
  Private = 'PRIVATE',
  Public = 'PUBLIC'
}

export type AppMutation = {
  __typename?: 'AppMutation';
  /** Create an app */
  createApp: App;
  /** Remove profile image (icon) for the app. Do nothing if there's no profile image associated. */
  removeProfileImage: App;
  /** Delete an App. Returns the ID of the background job receipt. Use BackgroundJobReceiptQuery to get the status of the job. */
  scheduleAppDeletion: BackgroundJobReceipt;
  /** Set display info for app */
  setAppInfo: App;
  /**
   * Set whether EAS Observe ingestion is paused for this app. Requires the ADMIN permission on
   * the owning account. An account-level pause takes precedence over this setting.
   */
  setObserveIngestionPaused: App;
  /** Require api token to send push notifs for experience */
  setPushSecurityEnabled: App;
  /** Set resource class experiment for app */
  setResourceClassExperiment: App;
  /** Set per-type caching configuration for the app. */
  setWorkflowCachingConfig: App;
};


export type AppMutation_CreateAppArgs = {
  appInput: AppInput;
};


export type AppMutation_RemoveProfileImageArgs = {
  appId: Scalars['ID']['input'];
};


export type AppMutation_ScheduleAppDeletionArgs = {
  appId: Scalars['ID']['input'];
};


export type AppMutation_SetAppInfoArgs = {
  appId: Scalars['ID']['input'];
  appInfo: AppInfoInput;
};


export type AppMutation_SetObserveIngestionPausedArgs = {
  appId: Scalars['ID']['input'];
  paused: Scalars['Boolean']['input'];
};


export type AppMutation_SetPushSecurityEnabledArgs = {
  appId: Scalars['ID']['input'];
  pushSecurityEnabled: Scalars['Boolean']['input'];
};


export type AppMutation_SetResourceClassExperimentArgs = {
  appId: Scalars['ID']['input'];
  resourceClassExperiment?: InputMaybe<ResourceClassExperiment>;
};


export type AppMutation_SetWorkflowCachingConfigArgs = {
  appId: Scalars['ID']['input'];
  config: WorkflowCachingConfigInput;
};

/** App-level notification preference */
export type AppNotificationPreference = NotificationPreference & {
  __typename?: 'AppNotificationPreference';
  app: App;
  enabled: Scalars['Boolean']['output'];
  event: NotificationEvent;
  type: NotificationType;
};

export type AppNotificationPreferenceInput = {
  appId: Scalars['ID']['input'];
  enabled: Scalars['Boolean']['input'];
  event: NotificationEvent;
  type: NotificationType;
};

export type AppObserve = {
  __typename?: 'AppObserve';
  appVersions: Array<AppObserveAppVersion>;
  /** SDKs that sent telemetry over the trailing 30 days, by the name each one reports. Null when the lookup fails. */
  clients?: Maybe<Array<AppObserveClient>>;
  /** @deprecated Use userEvents.list (or errors.occurrences for exceptions) instead. */
  customEventList: AppObserveCustomEventListConnection;
  /** @deprecated Use userEvents.names instead. */
  customEventNames: AppObserveCustomEventNames;
  /** Debug symbols that symbolicate native stack traces in errors. */
  debugSymbols: AppObserveDebugSymbols;
  /** Namespaced successor API (ENG-26160). Prefer over the flat `updates` field. */
  easUpdates: AppObserveEasUpdates;
  environments: Array<Scalars['String']['output']>;
  /**
   * Distinct unhandled-JS-error groups (the issues list), grouped by fingerprint.
   * @deprecated Use errors.groups instead.
   */
  errorGroups: AppObserveErrorGroups;
  /** Query window for errors and crashes. Other Observe data retains its existing access rules. */
  errorQueryAccess: AppObserveQueryAccess;
  /**
   * Headline error stats for the overview: crash-free rates and error/affected counts.
   * @deprecated Use errors.stats instead.
   */
  errorStats: AppObserveErrorStats;
  /** Namespaced successor API (ENG-26160). Prefer over the flat `errorGroups`/`errorStats` fields. */
  errors: AppObserveErrors;
  /** @deprecated Use metrics.list instead. */
  events: AppObserveEventsConnection;
  /** Feedback that app users send with `Observe.reportFeedback` (ENG-28846). */
  feedback: AppObserveFeedback;
  /** Whether the app sent Observe events in the last 3 months. */
  hasEvents: Scalars['Boolean']['output'];
  /** Highest Expo SDK version seen in telemetry over the trailing 30 days; null when none was reported. */
  latestExpoSdkVersion?: Maybe<Scalars['String']['output']>;
  /** A single log (user-defined event or error) by `event_id`. Null when missing or aged out of retention. */
  log?: Maybe<AppObserveLog>;
  /** Namespaced successor API (ENG-26160). Prefer over the flat `timeSeries`/`events` fields. */
  metrics: AppObserveMetrics;
  /** Namespaced successor API (ENG-26160). Prefer over the flat `navigationRoutes` field. */
  navigation: AppObserveNavigation;
  /** @deprecated Use navigation.routes instead. */
  navigationRoutes: AppObserveNavigationRoutesConnection;
  /** Namespaced successor API (ENG-26160). Prefer over the flat `overview*` fields. */
  overview: AppObserveOverview;
  /**
   * Active users and sessions for the Overview engagement band, across all versions.
   * @deprecated Use overview.engagement instead.
   */
  overviewEngagement: AppObserveOverviewEngagement;
  /**
   * Crash-free rates with previous-period comparison for the Overview stability tiles.
   * @deprecated Use overview.stability instead.
   */
  overviewStability: AppObserveOverviewStability;
  /** One session's metrics, logs and spans for the timeline (ENG-26160). Unknown session ids yield empty lists. */
  session: AppObserveSession;
  /** Written reviews of the project's app in an app store. */
  storeReviews: AppObserveStoreReviews;
  /** @deprecated Use metrics.timeSeries instead. */
  timeSeries: AppObserveTimeSeries;
  /** @deprecated Use hasEvents instead. */
  totalEventCount: Scalars['Int']['output'];
  /** Trace spans: today the HTTP request spans recorded with the SDK's networkTraces option (ENG-28448). */
  traces: AppObserveTraces;
  /**
   * Approximate count of unique users (`eas_client_id`) with at least one
   * supported-metric event in `[startTime, endTime)`. Uses a ClickHouse
   * HyperLogLog sketch, so the value can drift by a small percent on apps
   * with very large user bases. `metricNames` on the input is currently
   * ignored: the count is always over all supported metrics, matching the
   * universe used by `appVersions` headline counts.
   */
  uniqueActiveUserCount: Scalars['Int']['output'];
  /** Namespaced successor API (ENG-26160). Prefer over the flat `customEventNames`/`customEventList` fields. */
  userEvents: AppObserveUserEvents;
};


export type AppObserve_AppVersionsArgs = {
  input: AppObserveReleasesInput;
};


export type AppObserve_CustomEventListArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppObserveCustomEventListFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveCustomEventListOrderBy>;
};


export type AppObserve_CustomEventNamesArgs = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  orderBy?: InputMaybe<AppObserveCustomEventNamesOrderBy>;
  platform?: InputMaybe<AppObservePlatform>;
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};


export type AppObserve_EnvironmentsArgs = {
  endTime?: InputMaybe<Scalars['DateTime']['input']>;
  platform?: InputMaybe<AppObservePlatform>;
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime?: InputMaybe<Scalars['DateTime']['input']>;
};


export type AppObserve_ErrorGroupsArgs = {
  input: AppObserveErrorGroupsInput;
};


export type AppObserve_ErrorStatsArgs = {
  input: AppObserveErrorStatsInput;
};


export type AppObserve_EventsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppObserveEventsFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveEventsOrderBy>;
};


export type AppObserve_LogArgs = {
  id: Scalars['ID']['input'];
};


export type AppObserve_NavigationRoutesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter: AppObserveNavigationRoutesFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveNavigationRoutesOrderBy>;
};


export type AppObserve_OverviewEngagementArgs = {
  input: AppObserveOverviewEngagementInput;
};


export type AppObserve_OverviewStabilityArgs = {
  input: AppObserveOverviewStabilityInput;
};


export type AppObserve_SessionArgs = {
  id: Scalars['ID']['input'];
};


export type AppObserve_TimeSeriesArgs = {
  input: AppObserveTimeSeriesInput;
};


export type AppObserve_UniqueActiveUserCountArgs = {
  input: AppObserveReleasesInput;
};

export type AppObserveAppBuildEmbeddedSummary = {
  __typename?: 'AppObserveAppBuildEmbeddedSummary';
  eventCount: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  /**
   * Unique users whose most recent supported-metric event in the queried
   * range ran this build's embedded bundle.
   */
  lastSeenUserCount: Scalars['Int']['output'];
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveAppBuildNumber = {
  __typename?: 'AppObserveAppBuildNumber';
  appBuildNumber: Scalars['String']['output'];
  easBuilds: Array<AppObserveAppEasBuild>;
  /**
   * Summary restricted to events running this build's embedded bundle
   * (no OTA update applied). Null when the build has no such events
   * in the queried time range.
   */
  embedded?: Maybe<AppObserveAppBuildEmbeddedSummary>;
  eventCount: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  /**
   * Unique users whose most recent supported-metric event in the queried
   * range was on this (appVersion, appBuildNumber) tuple.
   */
  lastSeenUserCount: Scalars['Int']['output'];
  uniqueUserCount: Scalars['Int']['output'];
  /**
   * Updates seen on this build number in the queried time range. Each
   * entry's counts and EAS builds are scoped to this (appVersion,
   * appBuildNumber, appUpdateId) tuple.
   */
  updates: Array<AppObserveAppUpdate>;
};

export type AppObserveAppEasBuild = {
  __typename?: 'AppObserveAppEasBuild';
  easBuildId: Scalars['String']['output'];
  eventCount: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveAppUpdate = {
  __typename?: 'AppObserveAppUpdate';
  appUpdateId: Scalars['String']['output'];
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  easBuilds: Array<AppObserveAppEasBuild>;
  eventCount: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  /**
   * Unique users whose most recent supported-metric event in the queried
   * range matched this update at its current nesting level.
   */
  lastSeenUserCount: Scalars['Int']['output'];
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveAppVersion = {
  __typename?: 'AppObserveAppVersion';
  appVersion: Scalars['String']['output'];
  buildNumbers: Array<AppObserveAppBuildNumber>;
  eventCount: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  /**
   * Unique users whose most recent supported-metric event in
   * `[startTime, endTime)` was on this version. Each active user
   * contributes to exactly one version, so summing this field across the
   * returned versions yields the total active users in the window (equal
   * to `AppObserve.uniqueActiveUserCount` up to HyperLogLog noise).
   * A version may be returned with `lastSeenUserCount = 0` when
   * every user who touched it later moved to a newer version. Users with
   * no events in the window are not counted on any version.
   */
  lastSeenUserCount: Scalars['Int']['output'];
  metrics: Array<AppObserveAppVersionMetric>;
  uniqueUserCount: Scalars['Int']['output'];
  updates: Array<AppObserveAppUpdate>;
};

export type AppObserveAppVersionMetric = {
  __typename?: 'AppObserveAppVersionMetric';
  eventCount: Scalars['Int']['output'];
  metricName: Scalars['String']['output'];
  statistics: AppObserveVersionMarkerStatistics;
};

export type AppObserveClient = {
  __typename?: 'AppObserveClient';
  /** Highest telemetry.sdk.version seen for this name; null when none was reported. */
  latestVersion?: Maybe<Scalars['String']['output']>;
  /** The telemetry.sdk.name resource attribute, passed through as the SDK sent it. */
  name: Scalars['String']['output'];
};

export type AppObserveCustomEvent = {
  __typename?: 'AppObserveCustomEvent';
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  body?: Maybe<Scalars['String']['output']>;
  clientVersion?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  /** Human-friendly label from the expo.log.display_name attribute; null when the event was logged without one. */
  displayName?: Maybe<Scalars['String']['output']>;
  easClientId: Scalars['String']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  errorFingerprint?: Maybe<Scalars['String']['output']>;
  errorSource?: Maybe<Scalars['String']['output']>;
  eventName: Scalars['String']['output'];
  exceptionMessage?: Maybe<Scalars['String']['output']>;
  /** Symbolicated when a build or update with a matching source map exists; otherwise as reported. */
  exceptionStacktrace?: Maybe<Scalars['String']['output']>;
  /** Error fields below are populated only for exception events (eventName: exception). */
  exceptionType?: Maybe<Scalars['String']['output']>;
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  isFatal?: Maybe<Scalars['Boolean']['output']>;
  properties: Array<AppObserveEventProperty>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  sessionId?: Maybe<Scalars['String']['output']>;
  severityNumber?: Maybe<Scalars['Int']['output']>;
  severityText?: Maybe<Scalars['String']['output']>;
  /** Build whose uploaded source map symbolicated exceptionStacktrace; null when the stack trace is shown as reported or was symbolicated from an update. */
  symbolicationBuild?: Maybe<Build>;
  /** Update whose uploaded source map symbolicated exceptionStacktrace; null when the stack trace is shown as reported or was symbolicated from a build. */
  symbolicationUpdate?: Maybe<Update>;
  timestamp: Scalars['DateTime']['output'];
};

export type AppObserveCustomEventEdge = {
  __typename?: 'AppObserveCustomEventEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveCustomEvent;
};

export type AppObserveCustomEventListConnection = {
  __typename?: 'AppObserveCustomEventListConnection';
  edges: Array<AppObserveCustomEventEdge>;
  pageInfo: PageInfo;
};

export type AppObserveCustomEventListFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  deviceOsVersion?: InputMaybe<Scalars['String']['input']>;
  easClientId?: InputMaybe<Scalars['String']['input']>;
  endTime?: InputMaybe<Scalars['DateTime']['input']>;
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Restrict to one error group. Combine with the exception eventName to list a group's occurrences. */
  errorFingerprint?: InputMaybe<Scalars['String']['input']>;
  eventName?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  propertyFilters?: InputMaybe<Array<AppObserveCustomEventPropertyFilter>>;
  sessionId?: InputMaybe<Scalars['String']['input']>;
  startTime?: InputMaybe<Scalars['DateTime']['input']>;
};

export type AppObserveCustomEventListOrderBy = {
  direction: AppObserveEventsOrderByDirection;
  field: AppObserveCustomEventListOrderByField;
};

export enum AppObserveCustomEventListOrderByField {
  Timestamp = 'TIMESTAMP'
}

export type AppObserveCustomEventName = {
  __typename?: 'AppObserveCustomEventName';
  count: Scalars['Int']['output'];
  eventName: Scalars['String']['output'];
};

export type AppObserveCustomEventNames = {
  __typename?: 'AppObserveCustomEventNames';
  isTruncated: Scalars['Boolean']['output'];
  names: Array<AppObserveCustomEventName>;
};

export type AppObserveCustomEventNamesOrderBy = {
  direction: AppObserveCustomEventNamesOrderByDirection;
  field: AppObserveCustomEventNamesOrderByField;
};

export enum AppObserveCustomEventNamesOrderByDirection {
  Asc = 'ASC',
  Desc = 'DESC'
}

export enum AppObserveCustomEventNamesOrderByField {
  Count = 'COUNT',
  EventName = 'EVENT_NAME'
}

export type AppObserveCustomEventPropertyFilter = {
  key: Scalars['String']['input'];
  value: Scalars['String']['input'];
};

/** Debug symbols that EAS Observe uses to symbolicate native stack traces. */
export type AppObserveDebugSymbols = {
  __typename?: 'AppObserveDebugSymbols';
  /** An uploaded debug symbols archive of this app, or null if the app has no upload with this ID. */
  upload?: Maybe<AppDebugSymbolsUpload>;
  /** Uploaded debug symbols archives, newest first. */
  uploads: AppObserveDebugSymbolsUploadsConnection;
};


/** Debug symbols that EAS Observe uses to symbolicate native stack traces. */
export type AppObserveDebugSymbols_UploadArgs = {
  id: Scalars['ID']['input'];
};


/** Debug symbols that EAS Observe uses to symbolicate native stack traces. */
export type AppObserveDebugSymbols_UploadsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

export type AppObserveDebugSymbolsUploadEdge = {
  __typename?: 'AppObserveDebugSymbolsUploadEdge';
  cursor: Scalars['String']['output'];
  node: AppDebugSymbolsUpload;
};

export type AppObserveDebugSymbolsUploadsConnection = {
  __typename?: 'AppObserveDebugSymbolsUploadsConnection';
  edges: Array<AppObserveDebugSymbolsUploadEdge>;
  pageInfo: PageInfo;
};

/** EAS Update download activity (app_metrics download samples plus update metadata). */
export type AppObserveEasUpdates = {
  __typename?: 'AppObserveEasUpdates';
  /** Updates with download statistics. Forward pagination only. Defaults to newest first. */
  list: AppObserveUpdatesConnection;
};


/** EAS Update download activity (app_metrics download samples plus update metadata). */
export type AppObserveEasUpdates_ListArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  filter: AppObserveEasUpdatesFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveEasUpdatesOrderBy>;
};

export type AppObserveEasUpdatesFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveEasUpdatesOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveUpdatesOrderByField;
};

export type AppObserveEngagementInput = {
  /** Series bucket size. Defaults to one day. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

/** One error or crash (an app_events *.exception row). */
export type AppObserveError = AppObserveLog & {
  __typename?: 'AppObserveError';
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  body?: Maybe<Scalars['String']['output']>;
  clientVersion?: Maybe<Scalars['String']['output']>;
  /** Error code reported with the error (the expo.error.code attribute), e.g. UpdateFailedToLoad. */
  code?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  easClientId: Scalars['String']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  /** Raw log event name, e.g. exception, js.exception, native.exception. */
  eventName: Scalars['String']['output'];
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  fingerprint?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  isFatal?: Maybe<Scalars['Boolean']['output']>;
  kind: AppObserveErrorKind;
  message?: Maybe<Scalars['String']['output']>;
  /** Whether the binaries of a native crash have uploaded debug symbols. For an Android crash in a list, this is set and stacktrace is still as reported. */
  nativeSymbolication: AppObserveErrorNativeSymbolication;
  properties: Array<AppObserveEventProperty>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  sessionId?: Maybe<Scalars['String']['output']>;
  severityNumber?: Maybe<Scalars['Int']['output']>;
  severityText?: Maybe<Scalars['String']['output']>;
  source?: Maybe<Scalars['String']['output']>;
  /** Symbolicated when a build or update with a matching source map exists, or when a native crash's binaries have uploaded debug symbols; otherwise as reported. An Android crash is retraced from its R8 mapping file only by errors.error(id:); in a list it is as reported. */
  stacktrace?: Maybe<Scalars['String']['output']>;
  /** Build whose uploaded source map symbolicated stacktrace; null when the stack trace is shown as reported or was symbolicated from an update. */
  symbolicationBuild?: Maybe<Build>;
  /** Update whose uploaded source map symbolicated stacktrace; null when the stack trace is shown as reported or was symbolicated from a build. */
  symbolicationUpdate?: Maybe<Update>;
  timestamp: Scalars['DateTime']['output'];
  /** Original workflow runs triggered by this exact error occurrence. */
  triggeredWorkflowRuns: Array<WorkflowRun>;
  type?: Maybe<Scalars['String']['output']>;
};

export type AppObserveErrorAttributeFilter = {
  key: Scalars['String']['input'];
  value: Scalars['String']['input'];
};

export type AppObserveErrorBreakdownBucket = {
  __typename?: 'AppObserveErrorBreakdownBucket';
  count: Scalars['Int']['output'];
  /** Dimension value (app version, OS, device model, or country code). Empty string when unknown. */
  key: Scalars['String']['output'];
  uniqueUserCount: Scalars['Int']['output'];
};

export enum AppObserveErrorBreakdownDimension {
  AppVersion = 'APP_VERSION',
  Country = 'COUNTRY',
  Device = 'DEVICE',
  Os = 'OS'
}

export type AppObserveErrorConnection = {
  __typename?: 'AppObserveErrorConnection';
  edges: Array<AppObserveErrorEdge>;
  pageInfo: PageInfo;
};

export enum AppObserveErrorDebugSymbolsSource {
  /** Uploaded for this app. */
  App = 'APP',
  /** Stored by Expo for a binary that many apps ship unchanged, such as the Hermes framework. */
  Expo = 'EXPO'
}

export type AppObserveErrorEdge = {
  __typename?: 'AppObserveErrorEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveError;
};

export type AppObserveErrorGroup = {
  __typename?: 'AppObserveErrorGroup';
  affectedSessionCount: Scalars['Int']['output'];
  /** Error code reported with the error (the expo.error.code attribute), from the most recent occurrence. Null when the error was reported without one. */
  code?: Maybe<Scalars['String']['output']>;
  /** How the error was captured, from the most recent occurrence (e.g. global). */
  errorSource?: Maybe<Scalars['String']['output']>;
  eventCount: Scalars['Int']['output'];
  /** Error message, from the most recent occurrence. */
  exceptionMessage?: Maybe<Scalars['String']['output']>;
  /** Error class/type, from the most recent occurrence (e.g. TypeError). */
  exceptionType?: Maybe<Scalars['String']['output']>;
  /** Stable grouping key (sha256 over error kind + error type + entropy-normalized message). */
  fingerprint: Scalars['String']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  isFatal: Scalars['Boolean']['output'];
  /** Derived from the event name of the most recent occurrence. */
  kind: AppObserveErrorKind;
  lastSeenAt: Scalars['DateTime']['output'];
  /** Per-platform occurrence and unique-user counts, sorted by eventCount descending. Covers every device OS seen (iOS, Android, iPadOS, ...), so the counts sum to the group totals. */
  platformCounts: Array<AppObserveErrorGroupPlatformCount>;
  /** Distinct device OS values seen for this group (e.g. Android, iOS). */
  platforms: Array<Scalars['String']['output']>;
  /** Occurrences in the equal-length window before startTime, with the same filters. Null when the window is longer than 45 days, when the previous period starts more than 3 months ago (past the data retention), or, on the Free plan, when the previous period starts before the Errors query window. */
  previousPeriodEventCount?: Maybe<Scalars['Int']['output']>;
  /** Distinct users in the equal-length window before startTime, with the same filters. Null in the same cases as previousPeriodEventCount. */
  previousPeriodUniqueUserCount?: Maybe<Scalars['Int']['output']>;
  /** FATAL if any occurrence in the group was fatal, otherwise ERROR. */
  severity: AppObserveErrorSeverity;
  /** Occurrences over the query window, bucketed ascending. Sparse (empty buckets omitted); the client fills gaps. Renders as the list sparkline. Bucket width is set via AppObserveErrorGroupsInput.bucketIntervalMinutes. */
  timeSeries: Array<AppObserveErrorTimeSeriesBucket>;
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveErrorGroupBreakdown = {
  __typename?: 'AppObserveErrorGroupBreakdown';
  /** Buckets ordered by count descending. */
  buckets: Array<AppObserveErrorBreakdownBucket>;
  /** True when more buckets exist than were returned (top-N truncation). */
  isTruncated: Scalars['Boolean']['output'];
};

/** Filters for the per-group breakdown. Same release/time/platform filters used across Observe. */
export type AppObserveErrorGroupBreakdownInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  dimension: AppObserveErrorBreakdownDimension;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  fingerprint: Scalars['String']['input'];
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveErrorGroupPlatformCount = {
  __typename?: 'AppObserveErrorGroupPlatformCount';
  eventCount: Scalars['Int']['output'];
  /** Device OS value, e.g. iOS, Android, iPadOS. */
  platform: Scalars['String']['output'];
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveErrorGroups = {
  __typename?: 'AppObserveErrorGroups';
  groups: Array<AppObserveErrorGroup>;
  /** True when more groups exist than were returned (top-N truncation). */
  isTruncated: Scalars['Boolean']['output'];
};

export type AppObserveErrorGroupsInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** Bucket width in minutes for the per-group timeSeries field. Only used when timeSeries is selected. Defaults to 1440 (daily). */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  /** Restrict to errors reported with this error code (the expo.error.code attribute). */
  code?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Restrict to a single group, e.g. to fetch one group's header on the detail page. */
  fingerprint?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  orderBy?: InputMaybe<AppObserveErrorGroupsOrderBy>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  /** Restrict to fatal-only or non-fatal-only errors. */
  severity?: InputMaybe<AppObserveErrorSeverity>;
  /** Restrict to a capture source (e.g. global). */
  source?: InputMaybe<Scalars['String']['input']>;
  startTime: Scalars['DateTime']['input'];
};

export enum AppObserveErrorGroupsOrderBy {
  FirstSeen = 'FIRST_SEEN',
  LastSeen = 'LAST_SEEN',
  MostFrequent = 'MOST_FREQUENT',
  MostUsers = 'MOST_USERS'
}

/** JS covers both the legacy exception name and js.exception. NATIVE is native.exception. OTHER is any other *.exception event. */
export enum AppObserveErrorKind {
  Js = 'JS',
  Native = 'NATIVE',
  Other = 'OTHER'
}

export type AppObserveErrorNativeSymbolication = {
  __typename?: 'AppObserveErrorNativeSymbolication';
  /** Binaries in the trace that need debug symbols: those with a frame the device could not name, plus those with debug symbols. System libraries the device named are left out. */
  binaries: Array<AppObserveErrorNativeSymbolicationBinary>;
  status: AppObserveErrorNativeSymbolicationStatus;
};

export type AppObserveErrorNativeSymbolicationBinary = {
  __typename?: 'AppObserveErrorNativeSymbolicationBinary';
  /** DSYM: lowercase Mach-O UUID of the binary, which an uploaded dSYM must match. R8_MAPPING: the mapping ID in the frames, which the pg_map_id of an uploaded mapping file must match. */
  debugId: Scalars['String']['output'];
  /** Where the debug symbols of the binary come from. Null when hasDebugSymbols is false. */
  debugSymbolsSource?: Maybe<AppObserveErrorDebugSymbolsSource>;
  hasDebugSymbols: Scalars['Boolean']['output'];
  kind: AppObserveErrorNativeSymbolicationBinaryKind;
  /** DSYM: the binary name as it appears in the frames, the app executable or a framework. R8_MAPPING: mapping.txt. */
  name: Scalars['String']['output'];
};

export enum AppObserveErrorNativeSymbolicationBinaryKind {
  /** A Mach-O binary of an iOS app, which needs a dSYM. */
  Dsym = 'DSYM',
  /** The code of an Android build that R8 minified, which needs the R8 mapping file of the build. */
  R8Mapping = 'R8_MAPPING'
}

export enum AppObserveErrorNativeSymbolicationStatus {
  /** Every binary in the trace that needs debug symbols has them, but symbolicating one of them failed or ran out of time, so its frames show as reported. A later view tries again. */
  Incomplete = 'INCOMPLETE',
  /** No binary in the trace has debug symbols. */
  MissingSymbols = 'MISSING_SYMBOLS',
  /** Not a native crash, the crash report carries no binary UUIDs or R8 mapping ID to match debug symbols with, or no binary in the trace needs debug symbols. */
  NotApplicable = 'NOT_APPLICABLE',
  /** Some binaries in the trace have debug symbols. */
  Partial = 'PARTIAL',
  /** Every binary in the trace that needs debug symbols has them. */
  Symbolicated = 'SYMBOLICATED'
}

export type AppObserveErrorOccurrencesFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** Up to 5 filters combined with AND. Values must match exactly in string form. Use sessionId to filter by session.id. */
  attributeFilters?: InputMaybe<Array<AppObserveErrorAttributeFilter>>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  easClientId?: InputMaybe<Scalars['String']['input']>;
  endTime?: InputMaybe<Scalars['DateTime']['input']>;
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Restrict to one error group. */
  fingerprint?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  sessionId?: InputMaybe<Scalars['String']['input']>;
  startTime?: InputMaybe<Scalars['DateTime']['input']>;
};

export type AppObserveErrorOccurrencesOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveErrorOccurrencesOrderByField;
};

export enum AppObserveErrorOccurrencesOrderByField {
  Timestamp = 'TIMESTAMP'
}

/** AppObserveErrorStats for one platform; iOS includes iPadOS and tvOS. */
export type AppObserveErrorPlatformStats = {
  __typename?: 'AppObserveErrorPlatformStats';
  /** Distinct sessions on this platform that hit any exception, including installations outside the sampleRate sample. */
  affectedSessions: Scalars['Int']['output'];
  /** Distinct users on this platform that hit any exception, including installations outside the sampleRate sample. */
  affectedUsers: Scalars['Int']['output'];
  /** Fraction (0..1) of this platform's active sessions without a fatal error. Counts only installations in the sampleRate sample. */
  crashFreeSessions: Scalars['Float']['output'];
  /** Fraction (0..1) of this platform's active users without a fatal error. Counts only installations in the sampleRate sample. */
  crashFreeUsers: Scalars['Float']['output'];
  fatalCount: Scalars['Int']['output'];
  nonFatalCount: Scalars['Int']['output'];
  platform: AppObservePlatform;
  /** Total exception events in range on this platform. */
  totalErrors: Scalars['Int']['output'];
};

export enum AppObserveErrorSeverity {
  Error = 'ERROR',
  Fatal = 'FATAL'
}

export type AppObserveErrorStats = {
  __typename?: 'AppObserveErrorStats';
  /** Distinct sessions that hit any exception, including installations outside the sampleRate sample. */
  affectedSessions: Scalars['Int']['output'];
  /** Distinct users that hit any exception, including installations outside the sampleRate sample that send errors because of errorSampleRate. */
  affectedUsers: Scalars['Int']['output'];
  /** Fraction (0..1) of active sessions without a fatal error. Counts only installations in the sampleRate sample. Denominator spans app_metrics and app_events. */
  crashFreeSessions: Scalars['Float']['output'];
  /** Fraction (0..1) of active users without a fatal error. Counts only installations in the sampleRate sample. */
  crashFreeUsers: Scalars['Float']['output'];
  fatalCount: Scalars['Int']['output'];
  nonFatalCount: Scalars['Int']['output'];
  previousPeriodAffectedSessions?: Maybe<Scalars['Int']['output']>;
  previousPeriodAffectedUsers?: Maybe<Scalars['Int']['output']>;
  /** Also null when the previous period had no active sessions. */
  previousPeriodCrashFreeSessions?: Maybe<Scalars['Float']['output']>;
  /** Also null when the previous period had no active users. */
  previousPeriodCrashFreeUsers?: Maybe<Scalars['Float']['output']>;
  previousPeriodFatalCount?: Maybe<Scalars['Int']['output']>;
  previousPeriodNonFatalCount?: Maybe<Scalars['Int']['output']>;
  /**
   * The previousPeriod fields hold the same stats for the equal-length window before startTime,
   * with the same filters. They are null when the window is longer than 45 days, when the previous
   * period starts more than 3 months ago (past the data retention), or, on the Free plan, when the
   * previous period starts before the Errors query window.
   */
  previousPeriodTotalErrors?: Maybe<Scalars['Int']['output']>;
  /** Total exception events in range. */
  totalErrors: Scalars['Int']['output'];
};

/** Filters for the error-stats header. Same release/time/platform filters used across Observe. */
export type AppObserveErrorStatsInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveErrorTimeSeries = {
  __typename?: 'AppObserveErrorTimeSeries';
  buckets: Array<AppObserveErrorTimeSeriesBucket>;
  /**
   * Buckets for the equal-length window that ends at startTime, with the same filters and
   * bucketIntervalMinutes. Sparse like buckets: buckets with no errors are omitted. Null when the
   * window is longer than 45 days, when the earlier window starts more than 3 months ago (past the
   * data retention), or when the Free plan limits the Errors query range and the earlier window starts
   * before that limit. Queried only when a previousPeriod field is selected.
   */
  previousPeriodBuckets?: Maybe<Array<AppObserveErrorTimeSeriesBucket>>;
  /** Sum of fatalCount across previousPeriodBuckets. Null when previousPeriodBuckets is null. */
  previousPeriodTotalFatalCount?: Maybe<Scalars['Int']['output']>;
  /** Sum of nonFatalCount across previousPeriodBuckets. Null when previousPeriodBuckets is null. */
  previousPeriodTotalNonFatalCount?: Maybe<Scalars['Int']['output']>;
  /** Sum of fatalCount across all buckets. */
  totalFatalCount: Scalars['Int']['output'];
  /** Sum of nonFatalCount across all buckets. */
  totalNonFatalCount: Scalars['Int']['output'];
};

export type AppObserveErrorTimeSeriesBucket = {
  __typename?: 'AppObserveErrorTimeSeriesBucket';
  /** Approximate count of unique affected users in this bucket. Not summable across buckets. */
  affectedUsers: Scalars['Int']['output'];
  /** Start of the bucket interval. */
  bucket: Scalars['DateTime']['output'];
  fatalCount: Scalars['Int']['output'];
  nonFatalCount: Scalars['Int']['output'];
};

/** Filters for the error time series. Same release/time/platform filters used across Observe, plus the bucket size. */
export type AppObserveErrorTimeSeriesInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** Bucket width in minutes. Defaults to 60. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Restrict to one error group for the detail page's occurrences-over-time chart. Omit for the overview chart. */
  fingerprint?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

/** JS errors and native crashes: app_events *.exception rows. */
export type AppObserveErrors = {
  __typename?: 'AppObserveErrors';
  /** Breaks one error group down by app version, OS, device, or country. */
  breakdown: AppObserveErrorGroupBreakdown;
  /** A single error or crash by id. Null when missing, aged out, or the id belongs to a user-defined event. */
  error?: Maybe<AppObserveError>;
  /** Distinct error groups (the issues list), grouped by fingerprint. */
  groups: AppObserveErrorGroups;
  /** Individual error occurrences. Defaults to newest first. */
  occurrences: AppObserveErrorConnection;
  /** Headline error stats: crash-free rates and error/affected counts. */
  stats: AppObserveErrorStats;
  /** Time-bucketed exception counts split into fatal vs non-fatal. */
  timeSeries: AppObserveErrorTimeSeries;
};


/** JS errors and native crashes: app_events *.exception rows. */
export type AppObserveErrors_BreakdownArgs = {
  input: AppObserveErrorsBreakdownInput;
};


/** JS errors and native crashes: app_events *.exception rows. */
export type AppObserveErrors_ErrorArgs = {
  id: Scalars['ID']['input'];
};


/** JS errors and native crashes: app_events *.exception rows. */
export type AppObserveErrors_GroupsArgs = {
  input: AppObserveErrorsGroupsInput;
};


/** JS errors and native crashes: app_events *.exception rows. */
export type AppObserveErrors_OccurrencesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppObserveErrorOccurrencesFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveErrorOccurrencesOrderBy>;
};


/** JS errors and native crashes: app_events *.exception rows. */
export type AppObserveErrors_StatsArgs = {
  input: AppObserveErrorsStatsInput;
};


/** JS errors and native crashes: app_events *.exception rows. */
export type AppObserveErrors_TimeSeriesArgs = {
  input: AppObserveErrorsTimeSeriesInput;
};

export type AppObserveErrorsBreakdownInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  dimension: AppObserveErrorBreakdownDimension;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  fingerprint: Scalars['String']['input'];
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveErrorsGroupsInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** Bucket size for each group's timeSeries. Defaults to daily. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  /** Restrict to errors reported with this error code (the expo.error.code attribute). */
  code?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Restrict to one error group. */
  fingerprint?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  orderBy?: InputMaybe<AppObserveErrorGroupsOrderBy>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  severity?: InputMaybe<AppObserveErrorSeverity>;
  source?: InputMaybe<Scalars['String']['input']>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveErrorsStatsInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  /** Count only users and sessions with errors of this severity in affectedUsers and affectedSessions. The other counts and the crash-free rates do not change. */
  severity?: InputMaybe<AppObserveErrorSeverity>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveErrorsTimeSeriesInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Restrict to one error group. */
  fingerprint?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Restrict to one error kind (JS errors, native crashes, or other *.exception events). */
  kind?: InputMaybe<AppObserveErrorKind>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveEvent = {
  __typename?: 'AppObserveEvent';
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appName: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  clientVersion?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  customParams?: Maybe<Scalars['JSON']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceName?: Maybe<Scalars['String']['output']>;
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  easClientId: Scalars['String']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  eventBatchId: Scalars['ID']['output'];
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  metricName: Scalars['String']['output'];
  metricValue: Scalars['Float']['output'];
  parentSessionId?: Maybe<Scalars['String']['output']>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  routeName?: Maybe<Scalars['String']['output']>;
  sessionEventCount?: Maybe<Scalars['Int']['output']>;
  sessionId?: Maybe<Scalars['String']['output']>;
  tags: Scalars['JSON']['output'];
  timestamp: Scalars['DateTime']['output'];
  userEventCount?: Maybe<Scalars['Int']['output']>;
};

export type AppObserveEventEdge = {
  __typename?: 'AppObserveEventEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveEvent;
};

export type AppObserveEventProperty = {
  __typename?: 'AppObserveEventProperty';
  key: Scalars['String']['output'];
  type: AppObservePropertyType;
  value: Scalars['String']['output'];
};

export type AppObserveEventsConnection = {
  __typename?: 'AppObserveEventsConnection';
  edges: Array<AppObserveEventEdge>;
  pageInfo: PageInfo;
};

export type AppObserveEventsFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  /** Filter by the update the device was *running* at event time (the app_update_id column). */
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** Filter by the update that was *downloaded* (the expo.update_id tag), as surfaced by the EAS Update Recent updates download drill-down. Distinct from appUpdateId (running update); the two are not interchangeable. */
  downloadedUpdateId?: InputMaybe<Scalars['String']['input']>;
  easClientId?: InputMaybe<Scalars['String']['input']>;
  endTime?: InputMaybe<Scalars['DateTime']['input']>;
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  metricName?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  routeName?: InputMaybe<Scalars['String']['input']>;
  sessionId?: InputMaybe<Scalars['String']['input']>;
  startTime?: InputMaybe<Scalars['DateTime']['input']>;
};

export type AppObserveEventsOrderBy = {
  direction: AppObserveEventsOrderByDirection;
  field: AppObserveEventsOrderByField;
};

export enum AppObserveEventsOrderByDirection {
  Asc = 'ASC',
  Desc = 'DESC'
}

export enum AppObserveEventsOrderByField {
  MetricValue = 'METRIC_VALUE',
  Timestamp = 'TIMESTAMP'
}

/**
 * Feedback that app users send with `Observe.reportFeedback`: `expo.feedback` log rows. Every
 * report is sent regardless of sampling, so counts here are raw totals. A rating comes with its
 * scale, `min` to `max`, whole numbers with 0 ≤ min < max ≤ 10, such as 0 to 1 for thumbs or 1
 * to 5 for stars: the SDK sends nothing else, and the ingest rejects anything else (ENG-29120). A
 * rating stored without a scale reads as no rating.
 */
export type AppObserveFeedback = {
  __typename?: 'AppObserveFeedback';
  /**
   * Report counts per value of one dimension, such as country or device, for the filter options of
   * a report list. Same shape as the user event breakdown.
   */
  breakdown: AppObserveUserEventBreakdown;
  /** Individual reports. Defaults to newest first. */
  list: AppObserveFeedbackReportConnection;
  /** A single report by id. Null when missing, aged out of retention, or not a feedback report. */
  report?: Maybe<AppObserveFeedbackReport>;
  /** One group per feedback id (where in the app the feedback was collected) over the time range. */
  summary: AppObserveFeedbackSummary;
};


/**
 * Feedback that app users send with `Observe.reportFeedback`: `expo.feedback` log rows. Every
 * report is sent regardless of sampling, so counts here are raw totals. A rating comes with its
 * scale, `min` to `max`, whole numbers with 0 ≤ min < max ≤ 10, such as 0 to 1 for thumbs or 1
 * to 5 for stars: the SDK sends nothing else, and the ingest rejects anything else (ENG-29120). A
 * rating stored without a scale reads as no rating.
 */
export type AppObserveFeedback_BreakdownArgs = {
  input: AppObserveFeedbackBreakdownInput;
};


/**
 * Feedback that app users send with `Observe.reportFeedback`: `expo.feedback` log rows. Every
 * report is sent regardless of sampling, so counts here are raw totals. A rating comes with its
 * scale, `min` to `max`, whole numbers with 0 ≤ min < max ≤ 10, such as 0 to 1 for thumbs or 1
 * to 5 for stars: the SDK sends nothing else, and the ingest rejects anything else (ENG-29120). A
 * rating stored without a scale reads as no rating.
 */
export type AppObserveFeedback_ListArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter: AppObserveFeedbackListFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveFeedbackListOrderBy>;
};


/**
 * Feedback that app users send with `Observe.reportFeedback`: `expo.feedback` log rows. Every
 * report is sent regardless of sampling, so counts here are raw totals. A rating comes with its
 * scale, `min` to `max`, whole numbers with 0 ≤ min < max ≤ 10, such as 0 to 1 for thumbs or 1
 * to 5 for stars: the SDK sends nothing else, and the ingest rejects anything else (ENG-29120). A
 * rating stored without a scale reads as no rating.
 */
export type AppObserveFeedback_ReportArgs = {
  id: Scalars['ID']['input'];
};


/**
 * Feedback that app users send with `Observe.reportFeedback`: `expo.feedback` log rows. Every
 * report is sent regardless of sampling, so counts here are raw totals. A rating comes with its
 * scale, `min` to `max`, whole numbers with 0 ≤ min < max ≤ 10, such as 0 to 1 for thumbs or 1
 * to 5 for stars: the SDK sends nothing else, and the ingest rejects anything else (ENG-29120). A
 * rating stored without a scale reads as no rating.
 */
export type AppObserveFeedback_SummaryArgs = {
  input: AppObserveFeedbackSummaryInput;
};

export type AppObserveFeedbackBreakdownInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  deviceOsVersion?: InputMaybe<Scalars['String']['input']>;
  dimension: AppObserveUserEventBreakdownDimension;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Only these feedback ids, at most 100. Every id when absent. */
  feedbackIds?: InputMaybe<Array<Scalars['String']['input']>>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Maximum buckets to return, 1 to 100. Defaults to 100. */
  limit?: InputMaybe<Scalars['Int']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveFeedbackGroup = {
  __typename?: 'AppObserveFeedbackGroup';
  /**
   * Mean of each rating's position on its own scale, (rating - min) / (max - min), from 0 to 1, so
   * feedback ids and scales compare. Null when no report has a rating.
   */
  averageScore?: Maybe<Scalars['Float']['output']>;
  /** The `expo.feedback.id` the app passed to `Observe.reportFeedback`. */
  feedbackId: Scalars['String']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  lastSeenAt: Scalars['DateTime']['output'];
  /** Reports with a non-empty message. */
  messageCount: Scalars['Int']['output'];
  /** Reports with a rating and its scale. */
  ratingCount: Scalars['Int']['output'];
  reportCount: Scalars['Int']['output'];
  /**
   * One entry per rating scale the reports used, newest first: an app that changes its scale keeps
   * receiving the old one from older app versions. Empty when no report has a rating.
   */
  scales: Array<AppObserveFeedbackScaleSummary>;
};

export type AppObserveFeedbackListFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  deviceOsVersion?: InputMaybe<Scalars['String']['input']>;
  easClientId?: InputMaybe<Scalars['String']['input']>;
  endTime?: InputMaybe<Scalars['DateTime']['input']>;
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Only reports collected under this feedback id. */
  feedbackId?: InputMaybe<Scalars['String']['input']>;
  /** true: only reports with a message; false: only reports with a rating alone. Both when absent. */
  hasMessage?: InputMaybe<Scalars['Boolean']['input']>;
  /** true: only reports with a rating and its scale; false: only reports without one. Both when absent. */
  hasRating?: InputMaybe<Scalars['Boolean']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  /** Attributes the app attached to the report, such as a route. At most 5, including feedbackId. */
  propertyFilters?: InputMaybe<Array<AppObserveFeedbackPropertyFilter>>;
  /**
   * Only reports with this rating. On every scale unless ratingScale is set, so 4 matches both 4 on 1
   * to 5 and 4 on 1 to 10.
   */
  rating?: InputMaybe<Scalars['Int']['input']>;
  /** Only reports rated on this scale. */
  ratingScale?: InputMaybe<AppObserveFeedbackRatingScaleInput>;
  sessionId?: InputMaybe<Scalars['String']['input']>;
  startTime?: InputMaybe<Scalars['DateTime']['input']>;
  /** Only reports with this status. Supports forward pagination only (first and after). */
  status?: InputMaybe<AppObserveFeedbackReportStatus>;
};

export type AppObserveFeedbackListOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveFeedbackListOrderByField;
};

export enum AppObserveFeedbackListOrderByField {
  Timestamp = 'TIMESTAMP'
}

export type AppObserveFeedbackPropertyFilter = {
  key: Scalars['String']['input'];
  value: Scalars['String']['input'];
};

export type AppObserveFeedbackRatingCount = {
  __typename?: 'AppObserveFeedbackRatingCount';
  count: Scalars['Int']['output'];
  rating: Scalars['Float']['output'];
};

/** The scale a rating is on, from min to max. */
export type AppObserveFeedbackRatingScale = {
  __typename?: 'AppObserveFeedbackRatingScale';
  max: Scalars['Int']['output'];
  min: Scalars['Int']['output'];
};

export type AppObserveFeedbackRatingScaleInput = {
  max: Scalars['Int']['input'];
  min: Scalars['Int']['input'];
};

/** One feedback report (an `expo.feedback` app_events row). */
export type AppObserveFeedbackReport = {
  __typename?: 'AppObserveFeedbackReport';
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  clientVersion?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  /** When the status was last set to DONE. */
  doneAt?: Maybe<Scalars['DateTime']['output']>;
  /** Who last set the status to DONE. Null when nobody did, or when that user was deleted. */
  doneBy?: Maybe<Actor>;
  /** The notes given when the status was last set to DONE. */
  doneNotes?: Maybe<Scalars['String']['output']>;
  easClientId: Scalars['String']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  /** The `expo.feedback.id` the app passed to `Observe.reportFeedback`. */
  feedbackId: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  /** What the user wrote. Null when the report carries only a rating. */
  message?: Maybe<Scalars['String']['output']>;
  /** Attributes the app attached to the report, without the feedback id, rating and scale. */
  properties: Array<AppObserveEventProperty>;
  /** The rating, on the scale in ratingScale. Null when the report carries only a message. */
  rating?: Maybe<Scalars['Float']['output']>;
  /** The scale of the rating. Null when rating is null. */
  ratingScale?: Maybe<AppObserveFeedbackRatingScale>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  /** The notes given when the status was last set to REVIEWED. */
  reviewNotes?: Maybe<Scalars['String']['output']>;
  /** When the status was last set to REVIEWED. */
  reviewedAt?: Maybe<Scalars['DateTime']['output']>;
  /** Who last set the status to REVIEWED. Null when nobody did, or when that user was deleted. */
  reviewedBy?: Maybe<Actor>;
  sessionId?: Maybe<Scalars['String']['output']>;
  /** NEW until a project member sets another status. */
  status: AppObserveFeedbackReportStatus;
  timestamp: Scalars['DateTime']['output'];
};

export type AppObserveFeedbackReportConnection = {
  __typename?: 'AppObserveFeedbackReportConnection';
  edges: Array<AppObserveFeedbackReportEdge>;
  pageInfo: PageInfo;
};

export type AppObserveFeedbackReportEdge = {
  __typename?: 'AppObserveFeedbackReportEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveFeedbackReport;
};

/**
 * What a project has done with a feedback report. A report starts as NEW, and the statuses have no
 * fixed order: a report can go from NEW to DONE.
 */
export enum AppObserveFeedbackReportStatus {
  /** No more work is necessary. */
  Done = 'DONE',
  /** Nobody acted on the report. */
  New = 'NEW',
  /** A project member saw the report, and work remains. */
  Reviewed = 'REVIEWED'
}

/** The ratings of one feedback id on one scale. */
export type AppObserveFeedbackScaleSummary = {
  __typename?: 'AppObserveFeedbackScaleSummary';
  /** Mean of the ratings on this scale, in its own units, such as 4.1 on 1 to 5. */
  averageRating: Scalars['Float']['output'];
  /** The first report on this scale. */
  firstSeenAt: Scalars['DateTime']['output'];
  /** The last report on this scale. */
  lastSeenAt: Scalars['DateTime']['output'];
  /** The highest rating on the scale. */
  max: Scalars['Int']['output'];
  /** The lowest rating on the scale. */
  min: Scalars['Int']['output'];
  ratingCount: Scalars['Int']['output'];
  /**
   * Report count per rating value, ascending. A value no report used is absent, so a chart fills the
   * buckets from min to max with 0.
   */
  ratingCounts: Array<AppObserveFeedbackRatingCount>;
};

export type AppObserveFeedbackSummary = {
  __typename?: 'AppObserveFeedbackSummary';
  groups: Array<AppObserveFeedbackGroup>;
  /** True when more feedback ids exist than were returned (top-N truncation). */
  isTruncated: Scalars['Boolean']['output'];
  /** Feedback ids matching the input, including any truncated away. */
  totalGroupCount: Scalars['Int']['output'];
  /** Reports matching the input, over every feedback id, including any truncated away. */
  totalReportCount: Scalars['Int']['output'];
};

export type AppObserveFeedbackSummaryInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  deviceOsVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Only these feedback ids, at most 100. Every id when absent. */
  feedbackIds?: InputMaybe<Array<Scalars['String']['input']>>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Maximum groups to return, 1 to 500. Defaults to 500. */
  limit?: InputMaybe<Scalars['Int']['input']>;
  /** Defaults to the most reported id first. */
  orderBy?: InputMaybe<AppObserveFeedbackSummaryOrderBy>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveFeedbackSummaryOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveFeedbackSummaryOrderByField;
};

export enum AppObserveFeedbackSummaryOrderByField {
  Count = 'COUNT',
  FeedbackId = 'FEEDBACK_ID',
  LastSeen = 'LAST_SEEN'
}

/** Any app_events log row: a user-defined event or an error. */
export type AppObserveLog = {
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  body?: Maybe<Scalars['String']['output']>;
  clientVersion?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  easClientId: Scalars['String']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  properties: Array<AppObserveEventProperty>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  sessionId?: Maybe<Scalars['String']['output']>;
  severityNumber?: Maybe<Scalars['Int']['output']>;
  severityText?: Maybe<Scalars['String']['output']>;
  timestamp: Scalars['DateTime']['output'];
};

export type AppObserveLogConnection = {
  __typename?: 'AppObserveLogConnection';
  edges: Array<AppObserveLogEdge>;
  pageInfo: PageInfo;
};

export type AppObserveLogEdge = {
  __typename?: 'AppObserveLogEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveLog;
};

export type AppObserveLogsOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveLogsOrderByField;
};

export enum AppObserveLogsOrderByField {
  Timestamp = 'TIMESTAMP'
}

/** One performance-metric sample (a row in app_metrics). */
export type AppObserveMetric = {
  __typename?: 'AppObserveMetric';
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appName: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  clientVersion?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  customParams?: Maybe<Scalars['JSON']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceName?: Maybe<Scalars['String']['output']>;
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  easClientId: Scalars['String']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  eventBatchId: Scalars['ID']['output'];
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  name: Scalars['String']['output'];
  parentSessionId?: Maybe<Scalars['String']['output']>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  routeName?: Maybe<Scalars['String']['output']>;
  sessionEventCount?: Maybe<Scalars['Int']['output']>;
  sessionId?: Maybe<Scalars['String']['output']>;
  tags: Scalars['JSON']['output'];
  timestamp: Scalars['DateTime']['output'];
  userEventCount?: Maybe<Scalars['Int']['output']>;
  value: Scalars['Float']['output'];
};

export type AppObserveMetricConnection = {
  __typename?: 'AppObserveMetricConnection';
  edges: Array<AppObserveMetricEdge>;
  pageInfo: PageInfo;
};

export type AppObserveMetricEdge = {
  __typename?: 'AppObserveMetricEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveMetric;
};

export type AppObserveMetricTimeSeriesInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Metric name, e.g. `expo.app_startup.tti`. */
  name: Scalars['String']['input'];
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  routeName?: InputMaybe<Scalars['String']['input']>;
  startTime: Scalars['DateTime']['input'];
};

/** Performance metrics (the app_metrics table): startup, navigation, and update-download samples. */
export type AppObserveMetrics = {
  __typename?: 'AppObserveMetrics';
  /** Individual metric samples. Defaults to newest first. */
  list: AppObserveMetricConnection;
  /** A single metric sample by id. Null when missing or aged out; sessionEventCount/userEventCount are always null here. */
  metric?: Maybe<AppObserveMetric>;
  /** Time-bucketed aggregates for one metric, with app-version markers. */
  timeSeries: AppObserveTimeSeries;
};


/** Performance metrics (the app_metrics table): startup, navigation, and update-download samples. */
export type AppObserveMetrics_ListArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppObserveMetricsListFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveMetricsListOrderBy>;
};


/** Performance metrics (the app_metrics table): startup, navigation, and update-download samples. */
export type AppObserveMetrics_MetricArgs = {
  id: Scalars['ID']['input'];
};


/** Performance metrics (the app_metrics table): startup, navigation, and update-download samples. */
export type AppObserveMetrics_TimeSeriesArgs = {
  input: AppObserveMetricTimeSeriesInput;
};

export type AppObserveMetricsListFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  /** Filter by the update the device was *running* at sample time (the app_update_id column). */
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** Filter by the update that was *downloaded* (the expo.update_id tag). Distinct from appUpdateId (running update); the two are not interchangeable. */
  downloadedUpdateId?: InputMaybe<Scalars['String']['input']>;
  easClientId?: InputMaybe<Scalars['String']['input']>;
  endTime?: InputMaybe<Scalars['DateTime']['input']>;
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Metric name, e.g. `expo.app_startup.tti`. */
  name?: InputMaybe<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  routeName?: InputMaybe<Scalars['String']['input']>;
  sessionId?: InputMaybe<Scalars['String']['input']>;
  startTime?: InputMaybe<Scalars['DateTime']['input']>;
};

export type AppObserveMetricsListOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveMetricsListOrderByField;
};

export enum AppObserveMetricsListOrderByField {
  Timestamp = 'TIMESTAMP',
  Value = 'VALUE'
}

/** Navigation performance per route (app_metrics navigation samples). */
export type AppObserveNavigation = {
  __typename?: 'AppObserveNavigation';
  /** Per-route navigation summaries. */
  routes: AppObserveNavigationRoutesConnection;
};


/** Navigation performance per route (app_metrics navigation samples). */
export type AppObserveNavigation_RoutesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter: AppObserveNavigationFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveNavigationOrderBy>;
};

export type AppObserveNavigationFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  routeNames?: InputMaybe<Array<Scalars['String']['input']>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveNavigationOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveNavigationRoutesOrderByField;
};

/**
 * Per-route navigation timing breakdown. The "Navigations" count shown in the
 * dashboard is `coldTtr.count` (one cold-TTR event per user navigation).
 * Per-metric `median`/`p90` are null when `count` is 0 so the client can
 * distinguish "no data" from "0ms".
 */
export type AppObserveNavigationRoute = {
  __typename?: 'AppObserveNavigationRoute';
  coldTtr: AppObserveNavigationStat;
  routeName: Scalars['String']['output'];
  tti: AppObserveNavigationStat;
  warmTtr: AppObserveNavigationStat;
};

export type AppObserveNavigationRouteEdge = {
  __typename?: 'AppObserveNavigationRouteEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveNavigationRoute;
};

export type AppObserveNavigationRoutesConnection = {
  __typename?: 'AppObserveNavigationRoutesConnection';
  edges: Array<AppObserveNavigationRouteEdge>;
  pageInfo: PageInfo;
};

export type AppObserveNavigationRoutesFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  routeNames?: InputMaybe<Array<Scalars['String']['input']>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveNavigationRoutesOrderBy = {
  direction: AppObserveEventsOrderByDirection;
  field: AppObserveNavigationRoutesOrderByField;
};

export enum AppObserveNavigationRoutesOrderByField {
  MedianColdTtr = 'MEDIAN_COLD_TTR',
  MedianTti = 'MEDIAN_TTI',
  MedianWarmTtr = 'MEDIAN_WARM_TTR',
  NavigationCount = 'NAVIGATION_COUNT',
  P90ColdTtr = 'P90_COLD_TTR',
  P90Tti = 'P90_TTI',
  P90WarmTtr = 'P90_WARM_TTR',
  RouteName = 'ROUTE_NAME'
}

export type AppObserveNavigationStat = {
  __typename?: 'AppObserveNavigationStat';
  count: Scalars['Int']['output'];
  median?: Maybe<Scalars['Float']['output']>;
  p90?: Maybe<Scalars['Float']['output']>;
};

export enum AppObserveOrderDirection {
  Asc = 'ASC',
  Desc = 'DESC'
}

/** Overview-tab aggregates, across all versions unless a comparison narrows them. */
export type AppObserveOverview = {
  __typename?: 'AppObserveOverview';
  /** Active users per time bucket, and how many were on each requested version. */
  adoption: AppObserveOverviewAdoption;
  /** Active users and sessions for the engagement band. */
  engagement: AppObserveOverviewEngagement;
  /** Issue summaries for the Overview timeframe, without access to individual occurrences. */
  errorGroups: AppObserveErrorGroups;
  /** Crash-free rates with previous-period comparison for the stability tiles. */
  stability: AppObserveOverviewStability;
  /** Per-update comparison within one app version: the embedded bundle plus each OTA update. */
  updateComparison: AppObserveOverviewUpdateComparison;
  /** Per-version, per-platform metric summaries for the version-comparison matrix. */
  versionComparison: AppObserveOverviewVersionComparison;
};


/** Overview-tab aggregates, across all versions unless a comparison narrows them. */
export type AppObserveOverview_AdoptionArgs = {
  input: AppObserveOverviewAdoptionInput;
};


/** Overview-tab aggregates, across all versions unless a comparison narrows them. */
export type AppObserveOverview_EngagementArgs = {
  input: AppObserveEngagementInput;
};


/** Overview-tab aggregates, across all versions unless a comparison narrows them. */
export type AppObserveOverview_ErrorGroupsArgs = {
  input: AppObserveErrorsGroupsInput;
};


/** Overview-tab aggregates, across all versions unless a comparison narrows them. */
export type AppObserveOverview_StabilityArgs = {
  input: AppObserveStabilityInput;
};


/** Overview-tab aggregates, across all versions unless a comparison narrows them. */
export type AppObserveOverview_UpdateComparisonArgs = {
  input: AppObserveOverviewUpdateComparisonInput;
};


/** Overview-tab aggregates, across all versions unless a comparison narrows them. */
export type AppObserveOverview_VersionComparisonArgs = {
  input: AppObserveOverviewVersionComparisonInput;
};

export type AppObserveOverviewAdoption = {
  __typename?: 'AppObserveOverviewAdoption';
  /**
   * Buckets with activity, oldest first. Buckets with no active users are left out.
   * The first and last bucket cover only part of their interval when startTime or
   * endTime is not on a bucket boundary.
   */
  series: Array<AppObserveOverviewAdoptionBucket>;
};

export type AppObserveOverviewAdoptionBucket = {
  __typename?: 'AppObserveOverviewAdoptionBucket';
  /** Users active in the bucket, across all versions. */
  activeUserCount: Scalars['Int']['output'];
  bucketStart: Scalars['DateTime']['output'];
  /** One entry per reported version, in the same order in every bucket. */
  versions: Array<AppObserveOverviewAdoptionVersion>;
};

export type AppObserveOverviewAdoptionInput = {
  /**
   * Versions to report (max 10). When left out, the 5 versions with the most users in
   * any one bucket, the latest peak first. Users on other versions still count toward
   * each bucket's activeUserCount.
   */
  appVersions?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Series bucket size. Defaults to one day. At most 100 buckets. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveOverviewAdoptionVersion = {
  __typename?: 'AppObserveOverviewAdoptionVersion';
  appVersion: Scalars['String']['output'];
  /** Users whose latest event in the bucket was on this version. Each user counts toward one version per bucket. */
  userCount: Scalars['Int']['output'];
};

export type AppObserveOverviewAllReleases = {
  __typename?: 'AppObserveOverviewAllReleases';
  /** One entry per (metric, platform) with data in range; one entry per exact device platform. */
  metrics: Array<AppObserveOverviewVersionMetric>;
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveOverviewEngagement = {
  __typename?: 'AppObserveOverviewEngagement';
  activeUsers: AppObserveOverviewEngagementStat;
  sessions: AppObserveOverviewEngagementStat;
};

export type AppObserveOverviewEngagementBucket = {
  __typename?: 'AppObserveOverviewEngagementBucket';
  bucketStart: Scalars['DateTime']['output'];
  count: Scalars['Int']['output'];
};

/** Engagement-band filters. No release filters: the band always spans all versions. */
export type AppObserveOverviewEngagementInput = {
  /** Series bucket size. Defaults to one day. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveOverviewEngagementStat = {
  __typename?: 'AppObserveOverviewEngagementStat';
  /** Total for the equal-length window before startTime. Null when the window is longer than 45 days, since the previous period would fall outside the 90-day retention. */
  previousPeriodTotal?: Maybe<Scalars['Int']['output']>;
  /** Per-bucket approximate uniques; buckets do not sum to `total`. */
  series: Array<AppObserveOverviewEngagementBucket>;
  total: Scalars['Int']['output'];
};

export type AppObserveOverviewStability = {
  __typename?: 'AppObserveOverviewStability';
  /** Fatal exception events in range. */
  crashCount: Scalars['Int']['output'];
  /** Fraction (0..1) of active sessions without a fatal error. Counts only installations in the sampleRate sample. */
  crashFreeSessions: Scalars['Float']['output'];
  /** Fraction (0..1) of active users without a fatal error. Counts only installations in the sampleRate sample. */
  crashFreeUsers: Scalars['Float']['output'];
  /** Distinct users that hit a fatal error in range, including installations outside the sampleRate sample. */
  crashedUsers: Scalars['Int']['output'];
  /** Fatal exception events in the equal-length window before startTime. Null when the window is longer than 45 days. */
  previousPeriodCrashCount?: Maybe<Scalars['Int']['output']>;
  /** Same fractions for the equal-length window before startTime; null when it had no activity, or when the window is longer than 45 days and the previous period falls outside the 90-day retention. */
  previousPeriodCrashFreeSessions?: Maybe<Scalars['Float']['output']>;
  previousPeriodCrashFreeUsers?: Maybe<Scalars['Float']['output']>;
  /** Null when the window is longer than 45 days. */
  previousPeriodCrashedUsers?: Maybe<Scalars['Int']['output']>;
  series: Array<AppObserveOverviewStabilityBucket>;
  /** All exception events in range, for distinguishing quiet apps from crash-free ones. */
  totalErrors: Scalars['Int']['output'];
};

export type AppObserveOverviewStabilityBucket = {
  __typename?: 'AppObserveOverviewStabilityBucket';
  /** Approximate unique users that hit any exception in this bucket. Not summable across buckets. */
  affectedUsers: Scalars['Int']['output'];
  bucketStart: Scalars['DateTime']['output'];
  crashCount: Scalars['Int']['output'];
};

/** Stability-tile filters. No release filters: the tiles always span all versions. */
export type AppObserveOverviewStabilityInput = {
  /** Series bucket size. Defaults to one day. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveOverviewUpdate = {
  __typename?: 'AppObserveOverviewUpdate';
  /** Null for the embedded bundle. */
  appUpdateId?: Maybe<Scalars['ID']['output']>;
  /**
   * Downloads recorded in range across platforms; null when none were recorded
   * (and always for the embedded bundle). Download data is paid-only: on the
   * free tier and legacy plans this is always null.
   */
  downloadCount?: Maybe<Scalars['Int']['output']>;
  /** One entry per platform with downloads in range; empty for the embedded bundle and on the free tier and legacy plans. */
  downloads: Array<AppObserveOverviewUpdateDownload>;
  eventCount: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  isEmbedded: Scalars['Boolean']['output'];
  /** EAS update message; null for the embedded bundle or when the update row no longer exists. */
  message?: Maybe<Scalars['String']['output']>;
  /** One entry per (metric, platform) with data in range. */
  metrics: Array<AppObserveOverviewUpdateMetric>;
  /** When the update was published; null for the embedded bundle. */
  publishedAt?: Maybe<Scalars['DateTime']['output']>;
  /** Error stats for this update, one entry per platform with activity; iOS includes iPadOS and tvOS. */
  stability: Array<AppObserveErrorPlatformStats>;
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveOverviewUpdateComparison = {
  __typename?: 'AppObserveOverviewUpdateComparison';
  /** Embedded bundle first, then OTA updates oldest first. Only updates with runtime data appear. */
  updates: Array<AppObserveOverviewUpdate>;
};

export type AppObserveOverviewUpdateComparisonInput = {
  appVersion: Scalars['String']['input'];
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Metric names to aggregate. Defaults to all metrics available on the account's plan. */
  metricNames?: InputMaybe<Array<Scalars['String']['input']>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveOverviewUpdateDownload = {
  __typename?: 'AppObserveOverviewUpdateDownload';
  downloadCount: Scalars['Int']['output'];
  medianDownloadTime: Scalars['Float']['output'];
  platform: AppObservePlatform;
};

export type AppObserveOverviewUpdateMetric = {
  __typename?: 'AppObserveOverviewUpdateMetric';
  eventCount: Scalars['Int']['output'];
  metricName: Scalars['String']['output'];
  platform: AppObservePlatform;
  statistics: AppObserveVersionMarkerStatistics;
};

export type AppObserveOverviewVersion = {
  __typename?: 'AppObserveOverviewVersion';
  appVersion: Scalars['String']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  /** One entry per (metric, platform) with data in range; each device OS (iOS, iPadOS, tvOS, macOS, Android) is a separate platform. */
  metrics: Array<AppObserveOverviewVersionMetric>;
  /** Error stats for this version, one entry per platform with activity; iOS includes iPadOS and tvOS. */
  stability: Array<AppObserveErrorPlatformStats>;
  uniqueUserCount: Scalars['Int']['output'];
};

export type AppObserveOverviewVersionComparison = {
  __typename?: 'AppObserveOverviewVersionComparison';
  /** Aggregate across every release in range; the comparison baseline. */
  allReleases: AppObserveOverviewAllReleases;
  /** Every version with data in range, highest version first, for the version picker. */
  allVersions: Array<AppObserveOverviewVersionSummary>;
  /** Compared versions, lowest version first. Requested versions with no data are omitted. */
  versions: Array<AppObserveOverviewVersion>;
};

export type AppObserveOverviewVersionComparisonInput = {
  /** Versions to compare (max 10, any order). Defaults to the two highest versions. */
  appVersions?: InputMaybe<Array<Scalars['String']['input']>>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Metric names to aggregate. Defaults to all metrics available on the account's plan. */
  metricNames?: InputMaybe<Array<Scalars['String']['input']>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveOverviewVersionMetric = {
  __typename?: 'AppObserveOverviewVersionMetric';
  eventCount: Scalars['Int']['output'];
  metricName: Scalars['String']['output'];
  platform: AppObservePlatform;
  statistics: AppObserveVersionMarkerStatistics;
};

export type AppObserveOverviewVersionSummary = {
  __typename?: 'AppObserveOverviewVersionSummary';
  appVersion: Scalars['String']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  uniqueUserCount: Scalars['Int']['output'];
};

export enum AppObservePlatform {
  Android = 'ANDROID',
  Ios = 'IOS',
  Ipados = 'IPADOS',
  Macos = 'MACOS',
  Tvos = 'TVOS'
}

export enum AppObservePropertyType {
  Boolean = 'BOOLEAN',
  Json = 'JSON',
  Number = 'NUMBER',
  String = 'STRING'
}

export type AppObserveQueryAccess = {
  __typename?: 'AppObserveQueryAccess';
  earliestAccessibleTime?: Maybe<Scalars['DateTime']['output']>;
  maxLookbackDays?: Maybe<Scalars['Int']['output']>;
};

export type AppObserveReleasesInput = {
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  metricNames?: InputMaybe<Array<Scalars['String']['input']>>;
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveSession = {
  __typename?: 'AppObserveSession';
  id: Scalars['ID']['output'];
  /** Logs in the session: user-defined events and errors interleaved. */
  logs: AppObserveLogConnection;
  /** Metric samples in the session. */
  metrics: AppObserveMetricConnection;
  /** Trace spans in the session. Defaults to oldest first. */
  spans: AppObserveSpanConnection;
};


export type AppObserveSession_LogsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveLogsOrderBy>;
};


export type AppObserveSession_MetricsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveMetricsListOrderBy>;
};


export type AppObserveSession_SpansArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppObserveSessionSpanFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveSpanListOrderBy>;
};

/** Filters for the spans of one session. The session already bounds the query. */
export type AppObserveSessionSpanFilter = {
  hosts?: InputMaybe<Array<Scalars['String']['input']>>;
  httpStatusCodes?: InputMaybe<Array<Scalars['Int']['input']>>;
  kinds?: InputMaybe<Array<AppObserveSpanKind>>;
  minDurationMs?: InputMaybe<Scalars['Float']['input']>;
  names?: InputMaybe<Array<Scalars['String']['input']>>;
  rootOnly?: InputMaybe<Scalars['Boolean']['input']>;
  scopes?: InputMaybe<Array<Scalars['String']['input']>>;
  statusCodes?: InputMaybe<Array<AppObserveSpanStatusCode>>;
};

export type AppObserveSpan = {
  __typename?: 'AppObserveSpan';
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  /** Span attributes other than those extracted to dedicated fields. */
  attributes: Array<AppObserveEventProperty>;
  clientVersion?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  droppedAttributesCount: Scalars['Int']['output'];
  droppedEventsCount: Scalars['Int']['output'];
  /** Span links are not stored; this counts the links received. */
  droppedLinksCount: Scalars['Int']['output'];
  /** Keeps sub-millisecond precision. */
  durationMs: Scalars['Float']['output'];
  easClientId: Scalars['String']['output'];
  endTimestamp: Scalars['DateTime']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  events: Array<AppObserveSpanEvent>;
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  /** Null when the span is not an HTTP request span. */
  http?: Maybe<AppObserveSpanHttp>;
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  kind: AppObserveSpanKind;
  /** Per the producer's semantic conventions: the HTTP method for request spans. */
  name: Scalars['String']['output'];
  /** Null for a root span. */
  parentSpanId?: Maybe<Scalars['String']['output']>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  /**
   * The instrumentation scope that produced the span (OTLP scopeSpans.scope.name), such as
   * expo-observe.network. Empty when the span was sent without a scope or stored before scopes were kept.
   */
  scopeName: Scalars['String']['output'];
  sessionId?: Maybe<Scalars['String']['output']>;
  spanId: Scalars['String']['output'];
  startTimestamp: Scalars['DateTime']['output'];
  statusCode: AppObserveSpanStatusCode;
  statusMessage?: Maybe<Scalars['String']['output']>;
  traceId: Scalars['String']['output'];
};

export type AppObserveSpanAttributeFilter = {
  key: Scalars['String']['input'];
  value: Scalars['String']['input'];
};

export type AppObserveSpanConnection = {
  __typename?: 'AppObserveSpanConnection';
  edges: Array<AppObserveSpanEdge>;
  pageInfo: PageInfo;
};

export type AppObserveSpanEdge = {
  __typename?: 'AppObserveSpanEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveSpan;
};

export type AppObserveSpanEvent = {
  __typename?: 'AppObserveSpanEvent';
  /** The event's attributes as a JSON object. */
  attributes: Scalars['JSON']['output'];
  name: Scalars['String']['output'];
  timestamp: Scalars['DateTime']['output'];
};

/** HTTP request fields of a span, from the OpenTelemetry HTTP client semantic conventions. */
export type AppObserveSpanHttp = {
  __typename?: 'AppObserveSpanHttp';
  /** Set when the request failed before a response: an NSURLError code on iOS, an exception class on Android. */
  errorType?: Maybe<Scalars['String']['output']>;
  method?: Maybe<Scalars['String']['output']>;
  protocolVersion?: Maybe<Scalars['String']['output']>;
  /** On-the-wire bytes including headers. */
  requestSize?: Maybe<Scalars['Int']['output']>;
  responseSize?: Maybe<Scalars['Int']['output']>;
  /** Null when the request got no response. */
  statusCode?: Maybe<Scalars['Int']['output']>;
  /** Credentials and signing query parameters are redacted at ingestion. */
  urlFull?: Maybe<Scalars['String']['output']>;
  urlHost?: Maybe<Scalars['String']['output']>;
};

export enum AppObserveSpanKind {
  Client = 'CLIENT',
  Consumer = 'CONSUMER',
  Internal = 'INTERNAL',
  Producer = 'PRODUCER',
  Server = 'SERVER',
  Unspecified = 'UNSPECIFIED'
}

export type AppObserveSpanListFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** At most 5. Matches spans whose attribute has exactly this value. */
  attributeFilters?: InputMaybe<Array<AppObserveSpanAttributeFilter>>;
  easClientId?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** HTTP request spans to any of these hosts. */
  hosts?: InputMaybe<Array<Scalars['String']['input']>>;
  /** HTTP request spans with any of these response status codes. */
  httpStatusCodes?: InputMaybe<Array<Scalars['Int']['input']>>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  kinds?: InputMaybe<Array<AppObserveSpanKind>>;
  minDurationMs?: InputMaybe<Scalars['Float']['input']>;
  /** Span names, such as GET or POST. The cheapest filter: span name is in the table's sort key. */
  names?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  /** Only spans with no parent. */
  rootOnly?: InputMaybe<Scalars['Boolean']['input']>;
  /** Spans produced by any of these instrumentation scopes, such as expo-observe.network. */
  scopes?: InputMaybe<Array<Scalars['String']['input']>>;
  sessionId?: InputMaybe<Scalars['String']['input']>;
  startTime: Scalars['DateTime']['input'];
  statusCodes?: InputMaybe<Array<AppObserveSpanStatusCode>>;
  /** 32-character hex trace id. */
  traceId?: InputMaybe<Scalars['String']['input']>;
};

export type AppObserveSpanListOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveSpanListOrderByField;
};

export enum AppObserveSpanListOrderByField {
  StartTimestamp = 'START_TIMESTAMP'
}

export type AppObserveSpanName = {
  __typename?: 'AppObserveSpanName';
  count: Scalars['Int']['output'];
  kind: AppObserveSpanKind;
  name: Scalars['String']['output'];
  /**
   * The instrumentation scope that produced these spans, such as expo-observe.network. A name used
   * by two scopes comes back once per scope. Empty for spans sent without a scope.
   */
  scopeName: Scalars['String']['output'];
};

export type AppObserveSpanNames = {
  __typename?: 'AppObserveSpanNames';
  /** True when more names exist than were returned (top-N truncation). */
  isTruncated: Scalars['Boolean']['output'];
  names: Array<AppObserveSpanName>;
};

export type AppObserveSpanNamesInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Maximum names to return, 1 to 500. Defaults to 100. */
  limit?: InputMaybe<Scalars['Int']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  /** Spans produced by any of these instrumentation scopes, such as expo-observe.network. */
  scopes?: InputMaybe<Array<Scalars['String']['input']>>;
  startTime: Scalars['DateTime']['input'];
};

export enum AppObserveSpanStatusCode {
  Error = 'ERROR',
  Ok = 'OK',
  Unset = 'UNSET'
}

/** Stability-tile filters. No release filters: the tiles always span all versions. */
export type AppObserveStabilityInput = {
  /** Series bucket size. Defaults to one day. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

/** A written review of the app in a store. */
export type AppObserveStoreReview = {
  __typename?: 'AppObserveStoreReview';
  body?: Maybe<Scalars['String']['output']>;
  /** Null when the store does not tell when the review was written. */
  createdAt?: Maybe<Scalars['DateTime']['output']>;
  /** Unique across stores. It is not the ID that the store gives the review. */
  id: Scalars['ID']['output'];
  /** The star rating, from 1 to 5. */
  rating: Scalars['Int']['output'];
  /**
   * The developer's reply. Null when the review has none. A reply that the store did not publish
   * yet shows only to members who can use the account's credentials.
   */
  reply?: Maybe<AppObserveStoreReviewReply>;
  reviewerName?: Maybe<Scalars['String']['output']>;
  /** For the App Store, the three-letter territory code of the storefront. Null when the store has none. */
  storefront?: Maybe<Scalars['String']['output']>;
  /** Null when the store has no title for the review. */
  title?: Maybe<Scalars['String']['output']>;
};

export type AppObserveStoreReviewConnection = {
  __typename?: 'AppObserveStoreReviewConnection';
  edges: Array<AppObserveStoreReviewEdge>;
  pageInfo: PageInfo;
};

/** The store gives a cursor for a page and not for a review, so an edge has no cursor. */
export type AppObserveStoreReviewEdge = {
  __typename?: 'AppObserveStoreReviewEdge';
  node: AppObserveStoreReview;
};

export type AppObserveStoreReviewListFilter = {
  /** Only reviews with this star rating, from 1 to 5. */
  rating?: InputMaybe<Scalars['Int']['input']>;
};

export type AppObserveStoreReviewListOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveStoreReviewListOrderByField;
};

export enum AppObserveStoreReviewListOrderByField {
  CreatedAt = 'CREATED_AT',
  Rating = 'RATING'
}

/** The developer's reply to a review. */
export type AppObserveStoreReviewReply = {
  __typename?: 'AppObserveStoreReviewReply';
  body: Scalars['String']['output'];
  /** Null when the store has no state for a reply. */
  state?: Maybe<AppObserveStoreReviewReplyState>;
  updatedAt: Scalars['DateTime']['output'];
};

export enum AppObserveStoreReviewReplyState {
  /** The store received the reply and did not publish it yet. */
  Pending = 'PENDING',
  Published = 'PUBLISHED'
}

/** A store app whose written reviews the project shows. */
export type AppObserveStoreReviewSource = {
  __typename?: 'AppObserveStoreReviewSource';
  /** The app's identifier, saved when the source was connected. For the App Store, the bundle ID. */
  appIdentifier: Scalars['String']['output'];
  /** The app's name in the store, saved when the source was connected. */
  appName: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  /** The most characters that the store accepts in a reply to a review. */
  maxReplyLength: Scalars['Int']['output'];
  store: AppObserveStoreReviewStore;
  /** The store's own ID for the app. For the App Store, Apple's numeric app ID. */
  storeAppIdentifier: Scalars['String']['output'];
};

export enum AppObserveStoreReviewStore {
  AppStore = 'APP_STORE'
}

/**
 * Written reviews of the project's app in an app store. Expo reads them from the store with a key of
 * the account that owns the project, and stores no review.
 */
export type AppObserveStoreReviews = {
  __typename?: 'AppObserveStoreReviews';
  /**
   * One page of the written reviews of a source. Defaults to newest first. Expo reads the page from
   * the store and keeps it for 10 minutes. Pages go forward only: pass pageInfo.endCursor as after.
   */
  list: AppObserveStoreReviewConnection;
  /**
   * One written review of a source. Null when the store has no review with this ID. Expo reads the
   * review from the store and keeps it for 10 minutes.
   */
  review?: Maybe<AppObserveStoreReview>;
  /**
   * The store apps whose reviews the project shows, at most one for each store. Has no plan check,
   * so a project can always list and disconnect its sources.
   */
  sources: Array<AppObserveStoreReviewSource>;
};


/**
 * Written reviews of the project's app in an app store. Expo reads them from the store with a key of
 * the account that owns the project, and stores no review.
 */
export type AppObserveStoreReviews_ListArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppObserveStoreReviewListFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveStoreReviewListOrderBy>;
  storeReviewSourceId: Scalars['ID']['input'];
};


/**
 * Written reviews of the project's app in an app store. Expo reads them from the store with a key of
 * the account that owns the project, and stores no review.
 */
export type AppObserveStoreReviews_ReviewArgs = {
  storeReviewId: Scalars['ID']['input'];
  storeReviewSourceId: Scalars['ID']['input'];
};

export type AppObserveTimeSeries = {
  __typename?: 'AppObserveTimeSeries';
  appVersionMarkers: Array<AppObserveAppVersion>;
  buckets: Array<AppObserveTimeSeriesBucket>;
  eventCount: Scalars['Int']['output'];
  latestVersionStatistics?: Maybe<AppObserveVersionStatistics>;
  previousVersionStatistics?: Maybe<AppObserveVersionStatistics>;
  statistics: AppObserveTimeSeriesStatistics;
};

export type AppObserveTimeSeriesBucket = {
  __typename?: 'AppObserveTimeSeriesBucket';
  average?: Maybe<Scalars['Float']['output']>;
  bucket: Scalars['DateTime']['output'];
  count: Scalars['Int']['output'];
  max?: Maybe<Scalars['Float']['output']>;
  median?: Maybe<Scalars['Float']['output']>;
  min?: Maybe<Scalars['Float']['output']>;
  p80?: Maybe<Scalars['Float']['output']>;
  p90?: Maybe<Scalars['Float']['output']>;
  p99?: Maybe<Scalars['Float']['output']>;
};

export type AppObserveTimeSeriesInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  metricName: Scalars['String']['input'];
  platform?: InputMaybe<AppObservePlatform>;
  /** Filter to these platforms. Cannot be set together with platform. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  routeName?: InputMaybe<Scalars['String']['input']>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveTimeSeriesStatistics = {
  __typename?: 'AppObserveTimeSeriesStatistics';
  average?: Maybe<Scalars['Float']['output']>;
  count: Scalars['Int']['output'];
  max?: Maybe<Scalars['Float']['output']>;
  median?: Maybe<Scalars['Float']['output']>;
  min?: Maybe<Scalars['Float']['output']>;
  p80?: Maybe<Scalars['Float']['output']>;
  p90?: Maybe<Scalars['Float']['output']>;
  p99?: Maybe<Scalars['Float']['output']>;
};

export type AppObserveTrace = {
  __typename?: 'AppObserveTrace';
  id: Scalars['ID']['output'];
  /** True when the trace has more spans than were returned. */
  isTruncated: Scalars['Boolean']['output'];
  /** Oldest first. The root span, when present, is the one with no parent. */
  spans: Array<AppObserveSpan>;
};

/**
 * Trace spans (app_traces rows, one per span). Today the SDK records only HTTP request spans; the
 * API is generic so other span producers can be added without a schema change.
 */
export type AppObserveTraces = {
  __typename?: 'AppObserveTraces';
  /** Distinct span names, kinds and scopes with counts over the time range, most frequent first. */
  names: AppObserveSpanNames;
  /** A single span by id. Null when missing or aged out of retention. */
  span?: Maybe<AppObserveSpan>;
  /** Individual spans. Defaults to newest first. */
  spans: AppObserveSpanConnection;
  /** All spans of one trace by its 32-character hex trace id. Null when unknown or aged out of retention. */
  trace?: Maybe<AppObserveTrace>;
};


/**
 * Trace spans (app_traces rows, one per span). Today the SDK records only HTTP request spans; the
 * API is generic so other span producers can be added without a schema change.
 */
export type AppObserveTraces_NamesArgs = {
  input: AppObserveSpanNamesInput;
};


/**
 * Trace spans (app_traces rows, one per span). Today the SDK records only HTTP request spans; the
 * API is generic so other span producers can be added without a schema change.
 */
export type AppObserveTraces_SpanArgs = {
  id: Scalars['ID']['input'];
};


/**
 * Trace spans (app_traces rows, one per span). Today the SDK records only HTTP request spans; the
 * API is generic so other span producers can be added without a schema change.
 */
export type AppObserveTraces_SpansArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  filter: AppObserveSpanListFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveSpanListOrderBy>;
};


/**
 * Trace spans (app_traces rows, one per span). Today the SDK records only HTTP request spans; the
 * API is generic so other span producers can be added without a schema change.
 */
export type AppObserveTraces_TraceArgs = {
  id: Scalars['ID']['input'];
};

export type AppObserveUpdate = {
  __typename?: 'AppObserveUpdate';
  appUpdateId: Scalars['String']['output'];
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  /** Branch the update was published to. */
  branchName?: Maybe<Scalars['String']['output']>;
  downloadCount: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  /** Git commit the update was published from, when it was recorded. */
  gitCommitHash?: Maybe<Scalars['String']['output']>;
  medianDownloadTime: Scalars['Float']['output'];
  p90DownloadTime: Scalars['Float']['output'];
  /** Platform the update was published for: ios, android, or web. */
  platform?: Maybe<Scalars['String']['output']>;
  /** When the update was published, from the EAS Update record. */
  publishedAt?: Maybe<Scalars['DateTime']['output']>;
  /** Runtime version the update is compatible with. */
  runtimeVersion?: Maybe<Scalars['String']['output']>;
  /** ID of the update group this update belongs to. */
  updateGroupId?: Maybe<Scalars['String']['output']>;
};

export type AppObserveUpdateEdge = {
  __typename?: 'AppObserveUpdateEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveUpdate;
};

export type AppObserveUpdatesConnection = {
  __typename?: 'AppObserveUpdatesConnection';
  edges: Array<AppObserveUpdateEdge>;
  pageInfo: PageInfo;
  totalCount: Scalars['Int']['output'];
  totalDownloads: Scalars['Int']['output'];
};

export enum AppObserveUpdatesOrderByField {
  DownloadCount = 'DOWNLOAD_COUNT',
  FirstSeenAt = 'FIRST_SEEN_AT',
  MedianDownloadTime = 'MEDIAN_DOWNLOAD_TIME',
  P90DownloadTime = 'P90_DOWNLOAD_TIME'
}

/** One user-defined event (an app_events row that is not an exception or feedback). */
export type AppObserveUserEvent = AppObserveLog & {
  __typename?: 'AppObserveUserEvent';
  appBuildNumber: Scalars['String']['output'];
  appEasBuildId?: Maybe<Scalars['String']['output']>;
  appIdentifier: Scalars['String']['output'];
  appUpdateId?: Maybe<Scalars['String']['output']>;
  appUpdateMessage?: Maybe<Scalars['String']['output']>;
  appVersion: Scalars['String']['output'];
  body?: Maybe<Scalars['String']['output']>;
  clientVersion?: Maybe<Scalars['String']['output']>;
  countryCode?: Maybe<Scalars['String']['output']>;
  deviceLanguageTag?: Maybe<Scalars['String']['output']>;
  deviceModel: Scalars['String']['output'];
  deviceOs: Scalars['String']['output'];
  deviceOsVersion: Scalars['String']['output'];
  /** Human-friendly label from the expo.log.display_name attribute; null when the event was logged without one. */
  displayName?: Maybe<Scalars['String']['output']>;
  easClientId: Scalars['String']['output'];
  environment?: Maybe<Scalars['String']['output']>;
  expoSdkVersion?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  ingestedAt?: Maybe<Scalars['DateTime']['output']>;
  name: Scalars['String']['output'];
  properties: Array<AppObserveEventProperty>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  sessionId?: Maybe<Scalars['String']['output']>;
  severityNumber?: Maybe<Scalars['Int']['output']>;
  severityText?: Maybe<Scalars['String']['output']>;
  timestamp: Scalars['DateTime']['output'];
};

export type AppObserveUserEventBreakdown = {
  __typename?: 'AppObserveUserEventBreakdown';
  /** Buckets ordered by count descending. */
  buckets: Array<AppObserveUserEventBreakdownBucket>;
  /** True when more buckets exist than were returned (top-N truncation). */
  isTruncated: Scalars['Boolean']['output'];
  /** Number of distinct dimension values before truncation. */
  totalBucketCount: Scalars['Int']['output'];
};

export type AppObserveUserEventBreakdownBucket = {
  __typename?: 'AppObserveUserEventBreakdownBucket';
  count: Scalars['Int']['output'];
  /** Dimension value (app version, OS, device model, country code, or EAS client id). Empty string when unknown. */
  key: Scalars['String']['output'];
  uniqueUserCount: Scalars['Int']['output'];
};

export enum AppObserveUserEventBreakdownDimension {
  AppVersion = 'APP_VERSION',
  Country = 'COUNTRY',
  Device = 'DEVICE',
  Os = 'OS',
  OsVersion = 'OS_VERSION',
  User = 'USER'
}

export type AppObserveUserEventBreakdownInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  deviceOsVersion?: InputMaybe<Scalars['String']['input']>;
  dimension: AppObserveUserEventBreakdownDimension;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Maximum buckets to return, 1 to 100. Defaults to 100. */
  limit?: InputMaybe<Scalars['Int']['input']>;
  /** Event name. The reserved `exception` and `expo.feedback` names are rejected. */
  name: Scalars['String']['input'];
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveUserEventConnection = {
  __typename?: 'AppObserveUserEventConnection';
  edges: Array<AppObserveUserEventEdge>;
  pageInfo: PageInfo;
};

export type AppObserveUserEventCountBucket = {
  __typename?: 'AppObserveUserEventCountBucket';
  bucket: Scalars['DateTime']['output'];
  count: Scalars['Int']['output'];
};

export type AppObserveUserEventCountSeries = {
  __typename?: 'AppObserveUserEventCountSeries';
  /** Buckets with at least one occurrence, ascending. Empty buckets are omitted. */
  buckets: Array<AppObserveUserEventCountBucket>;
  name: Scalars['String']['output'];
  /** Sum of count across all buckets. */
  totalCount: Scalars['Int']['output'];
};

export type AppObserveUserEventCounts = {
  __typename?: 'AppObserveUserEventCounts';
  /** One series per requested name, in request order. */
  series: Array<AppObserveUserEventCountSeries>;
};

export type AppObserveUserEventCountsInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  /** Bucket width. Defaults to 60. The range must not exceed 2000 buckets. */
  bucketIntervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  deviceOsVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Event names to count. At most 10; the reserved `exception` and `expo.feedback` names are rejected. */
  names: Array<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveUserEventEdge = {
  __typename?: 'AppObserveUserEventEdge';
  cursor: Scalars['String']['output'];
  node: AppObserveUserEvent;
};

export type AppObserveUserEventListFilter = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  countryCode?: InputMaybe<Scalars['String']['input']>;
  deviceModel?: InputMaybe<Scalars['String']['input']>;
  deviceOsVersion?: InputMaybe<Scalars['String']['input']>;
  easClientId?: InputMaybe<Scalars['String']['input']>;
  endTime?: InputMaybe<Scalars['DateTime']['input']>;
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  /** Event name. The reserved `exception` and `expo.feedback` names are rejected; errors and feedback have their own namespaces. */
  name?: InputMaybe<Scalars['String']['input']>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  propertyFilters?: InputMaybe<Array<AppObserveUserEventPropertyFilter>>;
  sessionId?: InputMaybe<Scalars['String']['input']>;
  startTime?: InputMaybe<Scalars['DateTime']['input']>;
};

export type AppObserveUserEventListOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveUserEventListOrderByField;
};

export enum AppObserveUserEventListOrderByField {
  Timestamp = 'TIMESTAMP'
}

export type AppObserveUserEventName = {
  __typename?: 'AppObserveUserEventName';
  count: Scalars['Int']['output'];
  firstSeenAt: Scalars['DateTime']['output'];
  lastSeenAt: Scalars['DateTime']['output'];
  name: Scalars['String']['output'];
};

export type AppObserveUserEventNames = {
  __typename?: 'AppObserveUserEventNames';
  isTruncated: Scalars['Boolean']['output'];
  names: Array<AppObserveUserEventName>;
};

export type AppObserveUserEventNamesInput = {
  appBuildNumber?: InputMaybe<Scalars['String']['input']>;
  appEasBuildId?: InputMaybe<Scalars['String']['input']>;
  appUpdateId?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  endTime: Scalars['DateTime']['input'];
  environment?: InputMaybe<Scalars['String']['input']>;
  isEmbeddedUpdate?: InputMaybe<Scalars['Boolean']['input']>;
  orderBy?: InputMaybe<AppObserveUserEventNamesOrderBy>;
  /** Filter to these platforms. */
  platforms?: InputMaybe<Array<AppObservePlatform>>;
  startTime: Scalars['DateTime']['input'];
};

export type AppObserveUserEventNamesOrderBy = {
  direction: AppObserveOrderDirection;
  field: AppObserveUserEventNamesOrderByField;
};

export enum AppObserveUserEventNamesOrderByField {
  Count = 'COUNT',
  FirstSeen = 'FIRST_SEEN',
  LastSeen = 'LAST_SEEN',
  Name = 'NAME'
}

export type AppObserveUserEventPropertyFilter = {
  key: Scalars['String']['input'];
  value: Scalars['String']['input'];
};

/** User-defined events (`Observe.logEvent`): app_events log rows, excluding errors. */
export type AppObserveUserEvents = {
  __typename?: 'AppObserveUserEvents';
  /** Top values of one dimension (app version, OS, device, user, ...) for a single event name. */
  breakdown: AppObserveUserEventBreakdown;
  /** Time-bucketed occurrence counts, one series per requested event name. */
  counts: AppObserveUserEventCounts;
  /** A single user-defined event by id. Null when missing, aged out, or the id belongs to an error. */
  event?: Maybe<AppObserveUserEvent>;
  /** Individual user-defined events. Defaults to newest first. */
  list: AppObserveUserEventConnection;
  /** Distinct event names with counts over the time range. */
  names: AppObserveUserEventNames;
};


/** User-defined events (`Observe.logEvent`): app_events log rows, excluding errors. */
export type AppObserveUserEvents_BreakdownArgs = {
  input: AppObserveUserEventBreakdownInput;
};


/** User-defined events (`Observe.logEvent`): app_events log rows, excluding errors. */
export type AppObserveUserEvents_CountsArgs = {
  input: AppObserveUserEventCountsInput;
};


/** User-defined events (`Observe.logEvent`): app_events log rows, excluding errors. */
export type AppObserveUserEvents_EventArgs = {
  id: Scalars['ID']['input'];
};


/** User-defined events (`Observe.logEvent`): app_events log rows, excluding errors. */
export type AppObserveUserEvents_ListArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<AppObserveUserEventListFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<AppObserveUserEventListOrderBy>;
};


/** User-defined events (`Observe.logEvent`): app_events log rows, excluding errors. */
export type AppObserveUserEvents_NamesArgs = {
  input: AppObserveUserEventNamesInput;
};

export type AppObserveVersionMarkerStatistics = {
  __typename?: 'AppObserveVersionMarkerStatistics';
  average?: Maybe<Scalars['Float']['output']>;
  max?: Maybe<Scalars['Float']['output']>;
  median?: Maybe<Scalars['Float']['output']>;
  min?: Maybe<Scalars['Float']['output']>;
  p80?: Maybe<Scalars['Float']['output']>;
  p90?: Maybe<Scalars['Float']['output']>;
  p99?: Maybe<Scalars['Float']['output']>;
};

export type AppObserveVersionStatistics = {
  __typename?: 'AppObserveVersionStatistics';
  appVersion: Scalars['String']['output'];
  statistics: AppObserveVersionMarkerStatistics;
};

export enum AppPlatform {
  Android = 'ANDROID',
  Ios = 'IOS'
}

export enum AppPrivacy {
  Hidden = 'HIDDEN',
  Public = 'PUBLIC',
  Unlisted = 'UNLISTED'
}

export enum AppProfileImageWidth {
  ExtraLarge = 'EXTRA_LARGE',
  Large = 'LARGE',
  Medium = 'MEDIUM',
  Small = 'SMALL'
}

export type AppPushNotifications = {
  __typename?: 'AppPushNotifications';
  id: Scalars['ID']['output'];
  insights: AppPushNotificationsInsights;
};

export type AppPushNotificationsInsights = {
  __typename?: 'AppPushNotificationsInsights';
  id: Scalars['ID']['output'];
  notificationsSentOverTime: NotificationsSentOverTimeData;
  successFailureOverTime: NotificationsSentOverTimeData;
  totalNotificationsSent: Scalars['Int']['output'];
};


export type AppPushNotificationsInsights_NotificationsSentOverTimeArgs = {
  timespan: InsightsTimespan;
};


export type AppPushNotificationsInsights_SuccessFailureOverTimeArgs = {
  timespan: InsightsTimespan;
};


export type AppPushNotificationsInsights_TotalNotificationsSentArgs = {
  filters?: InputMaybe<Array<Scalars['JSON']['input']>>;
  timespan: InsightsTimespan;
};

export type AppQuery = {
  __typename?: 'AppQuery';
  /** Look up app by dev domain name, if one has been created */
  byDevDomainName: App;
  byFullName: App;
  /** Look up app by app id */
  byId: App;
};


export type AppQuery_ByDevDomainNameArgs = {
  name: Scalars['DevDomainName']['input'];
};


export type AppQuery_ByFullNameArgs = {
  fullName: Scalars['String']['input'];
};


export type AppQuery_ByIdArgs = {
  appId: Scalars['String']['input'];
};

export type AppStoreConnectApiKey = {
  __typename?: 'AppStoreConnectApiKey';
  account: Account;
  appleTeam?: Maybe<AppleTeam>;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  /** Null for individual (user-scoped) keys, which only support submissions. */
  issuerIdentifier?: Maybe<Scalars['String']['output']>;
  keyIdentifier: Scalars['String']['output'];
  keyP8: Scalars['String']['output'];
  name?: Maybe<Scalars['String']['output']>;
  remoteAppStoreConnectApps: Array<RemoteAppStoreConnectApp>;
  roles?: Maybe<Array<AppStoreConnectUserRole>>;
  updatedAt: Scalars['DateTime']['output'];
};


export type AppStoreConnectApiKey_RemoteAppStoreConnectAppsArgs = {
  bundleIdentifier?: InputMaybe<Scalars['String']['input']>;
};

export type AppStoreConnectApiKeyInput = {
  appleTeamId?: InputMaybe<Scalars['ID']['input']>;
  /**
   * Omit for individual (user-scoped) keys, which have no issuer ID and only
   * support submissions.
   */
  issuerIdentifier?: InputMaybe<Scalars['String']['input']>;
  keyIdentifier: Scalars['String']['input'];
  keyP8: Scalars['String']['input'];
  name?: InputMaybe<Scalars['String']['input']>;
  roles?: InputMaybe<Array<AppStoreConnectUserRole>>;
};

export type AppStoreConnectApiKeyMutation = {
  __typename?: 'AppStoreConnectApiKeyMutation';
  /** Create an App Store Connect Api Key for an Apple Team */
  createAppStoreConnectApiKey: AppStoreConnectApiKey;
  /** Delete an App Store Connect Api Key */
  deleteAppStoreConnectApiKey: DeleteAppStoreConnectApiKeyResult;
  /** Update an App Store Connect Api Key for an Apple Team */
  updateAppStoreConnectApiKey: AppStoreConnectApiKey;
};


export type AppStoreConnectApiKeyMutation_CreateAppStoreConnectApiKeyArgs = {
  accountId: Scalars['ID']['input'];
  appStoreConnectApiKeyInput: AppStoreConnectApiKeyInput;
};


export type AppStoreConnectApiKeyMutation_DeleteAppStoreConnectApiKeyArgs = {
  id: Scalars['ID']['input'];
};


export type AppStoreConnectApiKeyMutation_UpdateAppStoreConnectApiKeyArgs = {
  appStoreConnectApiKeyUpdateInput: AppStoreConnectApiKeyUpdateInput;
  id: Scalars['ID']['input'];
};

export type AppStoreConnectApiKeyQuery = {
  __typename?: 'AppStoreConnectApiKeyQuery';
  byId: AppStoreConnectApiKey;
};


export type AppStoreConnectApiKeyQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type AppStoreConnectApiKeyUpdateInput = {
  appleTeamId?: InputMaybe<Scalars['ID']['input']>;
};

export type AppStoreConnectApp = {
  __typename?: 'AppStoreConnectApp';
  app: App;
  appStoreConnectApiKey: AppStoreConnectApiKey;
  ascAppIdentifier: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  remoteAppStoreConnectApp?: Maybe<RemoteAppStoreConnectApp>;
  updatedAt: Scalars['DateTime']['output'];
  webhookEventTypes: Array<Scalars['String']['output']>;
  webhookIdentifier: Scalars['ID']['output'];
};

export type AppStoreConnectAppInput = {
  appId: Scalars['ID']['input'];
  appStoreConnectApiKeyId: Scalars['ID']['input'];
  ascAppIdentifier: Scalars['String']['input'];
};

export type AppStoreConnectAppMutation = {
  __typename?: 'AppStoreConnectAppMutation';
  /** Create an App Store Connect app for an Expo app. */
  createAppStoreConnectApp: AppStoreConnectApp;
  /** Delete an App Store Connect app by ID. */
  deleteAppStoreConnectApp: DeleteAppStoreConnectAppResult;
};


export type AppStoreConnectAppMutation_CreateAppStoreConnectAppArgs = {
  appStoreConnectAppInput: AppStoreConnectAppInput;
};


export type AppStoreConnectAppMutation_DeleteAppStoreConnectAppArgs = {
  appStoreConnectAppId: Scalars['ID']['input'];
};

export type AppStoreConnectBuild = {
  __typename?: 'AppStoreConnectBuild';
  ascBuildIdentifier: Scalars['String']['output'];
  buildNumber?: Maybe<Scalars['String']['output']>;
  expirationDate?: Maybe<Scalars['DateTime']['output']>;
  minOsVersion?: Maybe<Scalars['String']['output']>;
  processingState: AppStoreConnectBuildProcessingState;
  uploadedDate?: Maybe<Scalars['DateTime']['output']>;
};

export enum AppStoreConnectBuildProcessingState {
  Failed = 'FAILED',
  Invalid = 'INVALID',
  Processing = 'PROCESSING',
  Valid = 'VALID'
}

export type AppStoreConnectBuildUpload = {
  __typename?: 'AppStoreConnectBuildUpload';
  appStoreConnectBuild?: Maybe<AppStoreConnectBuild>;
  ascBuildUploadIdentifier: Scalars['String']['output'];
  buildNumber?: Maybe<Scalars['String']['output']>;
  createdDate?: Maybe<Scalars['DateTime']['output']>;
  uploadState: AppStoreConnectBuildUploadState;
  uploadedDate?: Maybe<Scalars['DateTime']['output']>;
  version?: Maybe<Scalars['String']['output']>;
};

export enum AppStoreConnectBuildUploadState {
  AwaitingUpload = 'AWAITING_UPLOAD',
  Complete = 'COMPLETE',
  Failed = 'FAILED',
  Processing = 'PROCESSING'
}

export enum AppStoreConnectUserRole {
  AccessToReports = 'ACCESS_TO_REPORTS',
  AccountHolder = 'ACCOUNT_HOLDER',
  Admin = 'ADMIN',
  AppManager = 'APP_MANAGER',
  CloudManagedAppDistribution = 'CLOUD_MANAGED_APP_DISTRIBUTION',
  CloudManagedDeveloperId = 'CLOUD_MANAGED_DEVELOPER_ID',
  CreateApps = 'CREATE_APPS',
  CustomerSupport = 'CUSTOMER_SUPPORT',
  Developer = 'DEVELOPER',
  Finance = 'FINANCE',
  ImageManager = 'IMAGE_MANAGER',
  Marketing = 'MARKETING',
  ReadOnly = 'READ_ONLY',
  Sales = 'SALES',
  Technical = 'TECHNICAL',
  Unknown = 'UNKNOWN'
}

/** Whether a project has an App Store Connect connection for its ASC-triggered workflows. */
export enum AppStoreConnectWorkflowConnectionStatus {
  /** An App Store Connect app connection is linked to this project. */
  HasWorkflowsIsConnected = 'HAS_WORKFLOWS_IS_CONNECTED',
  /** The project has App Store Connect-triggered workflows but no connection. */
  HasWorkflowsMissingConnection = 'HAS_WORKFLOWS_MISSING_CONNECTION',
  /** The project has no workflows with an on.app_store_connect trigger. */
  NoAppStoreConnectWorkflows = 'NO_APP_STORE_CONNECT_WORKFLOWS'
}

export type AppSubmissionEdge = {
  __typename?: 'AppSubmissionEdge';
  cursor: Scalars['String']['output'];
  node: Submission;
};

export type AppSubmissionsConnection = {
  __typename?: 'AppSubmissionsConnection';
  edges: Array<AppSubmissionEdge>;
  pageInfo: PageInfo;
};

export type AppUpdateEdge = {
  __typename?: 'AppUpdateEdge';
  cursor: Scalars['String']['output'];
  node: Update;
};

export type AppUpdatesConnection = {
  __typename?: 'AppUpdatesConnection';
  edges: Array<AppUpdateEdge>;
  pageInfo: PageInfo;
};

export enum AppUploadSessionType {
  ObserveDebugSymbols = 'OBSERVE_DEBUG_SYMBOLS',
  ProfileImageUpload = 'PROFILE_IMAGE_UPLOAD'
}

export type AppUsageMetric = {
  __typename?: 'AppUsageMetric';
  id: Scalars['ID']['output'];
  metricType: UsageMetricType;
  serviceMetric: EasServiceMetric;
  timestamp: Scalars['DateTime']['output'];
  value: Scalars['Float']['output'];
};

export type AppUsageMetricTotal = {
  __typename?: 'AppUsageMetricTotal';
  billingPeriod: BillingPeriod;
  id: Scalars['ID']['output'];
  planMetrics: Array<EstimatedUsage>;
  /** Total cost of overages, in cents */
  totalCost: Scalars['Float']['output'];
  /** Services whose estimates could not be computed and are omitted from the other fields. */
  unavailableServiceUsageMetrics: Array<UnavailableServiceUsageMetric>;
};

export type AppUsageMetrics = {
  __typename?: 'AppUsageMetrics';
  byBillingPeriod: AppUsageMetricTotal;
  metricsForServiceMetric: Array<AppUsageMetric>;
};


export type AppUsageMetrics_ByBillingPeriodArgs = {
  date: Scalars['DateTime']['input'];
  service?: InputMaybe<EasService>;
};


export type AppUsageMetrics_MetricsForServiceMetricArgs = {
  filterParams?: InputMaybe<Scalars['JSONObject']['input']>;
  granularity: UsageMetricsGranularity;
  serviceMetric: EasServiceMetric;
  timespan: UsageMetricsTimespan;
};

/** Represents Play Store/App Store version of an application */
export type AppVersion = {
  __typename?: 'AppVersion';
  /**
   * Store identifier for an application
   *  - Android - applicationId
   *  - iOS - bundle identifier
   */
  applicationIdentifier: Scalars['String']['output'];
  /**
   * Value that identifies build in a store (it's visible to developers, but not to end users)
   * - Android - versionCode in build.gradle ("android.versionCode" field in app.json)
   * - iOS - CFBundleVersion in Info.plist ("ios.buildNumber" field in app.json)
   */
  buildVersion: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  platform: AppPlatform;
  runtimeVersion?: Maybe<Scalars['String']['output']>;
  /**
   * User-facing version in a store
   * - Android - versionName in build.gradle ("version" field in app.json)
   * - iOS - CFBundleShortVersionString in Info.plist ("version" field in app.json)
   */
  storeVersion: Scalars['String']['output'];
};

export type AppVersionInput = {
  appId: Scalars['ID']['input'];
  applicationIdentifier: Scalars['String']['input'];
  buildVersion: Scalars['String']['input'];
  platform: AppPlatform;
  runtimeVersion?: InputMaybe<Scalars['String']['input']>;
  storeVersion: Scalars['String']['input'];
};

export type AppVersionMutation = {
  __typename?: 'AppVersionMutation';
  /** Create an app version */
  createAppVersion: AppVersion;
};


export type AppVersionMutation_CreateAppVersionArgs = {
  appVersionInput: AppVersionInput;
};

export type AppWithGithubRepositoryInput = {
  accountId: Scalars['ID']['input'];
  appInfo?: InputMaybe<AppInfoInput>;
  installationIdentifier?: InputMaybe<Scalars['String']['input']>;
  projectName: Scalars['String']['input'];
};

export type AppWorkflowCacheEdge = {
  __typename?: 'AppWorkflowCacheEdge';
  cursor: Scalars['String']['output'];
  node: WorkflowCache;
};

export type AppWorkflowCachesConnection = {
  __typename?: 'AppWorkflowCachesConnection';
  edges: Array<AppWorkflowCacheEdge>;
  pageInfo: PageInfo;
};

export type AppWorkflowFilterInput = {
  requestedGitRef?: InputMaybe<Scalars['String']['input']>;
};

export type AppWorkflowRunEdge = {
  __typename?: 'AppWorkflowRunEdge';
  cursor: Scalars['String']['output'];
  node: WorkflowRun;
};

export type AppWorkflowRunFilterInput = {
  requestedGitRef?: InputMaybe<Scalars['String']['input']>;
  searchTerm?: InputMaybe<Scalars['String']['input']>;
  status?: InputMaybe<WorkflowRunStatus>;
  timeRange?: InputMaybe<WorkflowRunTimeRangeInput>;
  workflowId?: InputMaybe<Scalars['ID']['input']>;
};

export type AppWorkflowRunGitBranchEdge = {
  __typename?: 'AppWorkflowRunGitBranchEdge';
  cursor: Scalars['String']['output'];
  node: AppWorkflowRunGitBranchNode;
};

export type AppWorkflowRunGitBranchNode = {
  __typename?: 'AppWorkflowRunGitBranchNode';
  lastRunAt: Scalars['DateTime']['output'];
  name: Scalars['String']['output'];
};

export type AppWorkflowRunGitBranchesConnection = {
  __typename?: 'AppWorkflowRunGitBranchesConnection';
  edges: Array<AppWorkflowRunGitBranchEdge>;
  pageInfo: PageInfo;
};

export type AppWorkflowRunTimeRangeInput = {
  earliest?: InputMaybe<Scalars['DateTime']['input']>;
  latest?: InputMaybe<Scalars['DateTime']['input']>;
};

export type AppWorkflowRunsConnection = {
  __typename?: 'AppWorkflowRunsConnection';
  edges: Array<AppWorkflowRunEdge>;
  pageInfo: PageInfo;
};

export type AppWorkflowsInsights = {
  __typename?: 'AppWorkflowsInsights';
  overviewMetrics: WorkflowsInsightsOverviewMetrics;
  /**
   * Buckets start at the requested timespan start and advance by the granularity interval, so
   * their boundaries follow the requested range. The last bucket is shorter when the timespan is
   * not a whole number of intervals.
   */
  runsOverTime: WorkflowsInsightsRunsOverTimeData;
  workflows: WorkflowsInsightsWorkflowConnection;
};


export type AppWorkflowsInsights_OverviewMetricsArgs = {
  filters?: InputMaybe<WorkflowsInsightsFiltersInput>;
  timespan: WorkflowsInsightsTimespanInput;
};


export type AppWorkflowsInsights_RunsOverTimeArgs = {
  filters?: InputMaybe<WorkflowsInsightsFiltersInput>;
  granularity: WorkflowsInsightsRunsOverTimeGranularity;
  timespan: WorkflowsInsightsTimespanInput;
};


export type AppWorkflowsInsights_WorkflowsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  filters?: InputMaybe<WorkflowsInsightsFiltersInput>;
  first: Scalars['Int']['input'];
  timespan: WorkflowsInsightsTimespanInput;
};

export type AppiumRunSessionRemoteConfig = {
  __typename?: 'AppiumRunSessionRemoteConfig';
  /** Appium server URL for the remote device. */
  appiumUrl: Scalars['String']['output'];
  /** W3C capabilities for the device that backs this session. */
  capabilities: Scalars['JSONObject']['output'];
  /**
   * Fingerprint of the reverse-tunnel server key for the client to pin. Null when
   * the session does not use local egress.
   */
  egressFingerprint?: Maybe<Scalars['String']['output']>;
  /**
   * Loopback port on the device host that the local egress client must serve
   * through the tunnel. Null when the session does not use local egress.
   */
  egressPort?: Maybe<Scalars['Int']['output']>;
  /**
   * Secret the local egress client presents to the reverse-tunnel endpoint. Null
   * when the session does not use local egress.
   */
  egressToken?: Maybe<Scalars['String']['output']>;
  /**
   * Reverse-tunnel endpoint the local egress client connects to. Null when the
   * session does not use local egress.
   */
  egressUrl?: Maybe<Scalars['String']['output']>;
  /** URL of the preview server, for reaching its API rather than its page. */
  previewApiUrl?: Maybe<Scalars['String']['output']>;
  /** Session token gating the web preview. Null when the preview runs ungated. */
  webPreviewToken?: Maybe<Scalars['String']['output']>;
  /**
   * URL of the web preview surface for the session. Null when a web preview is
   * not available for the session.
   */
  webPreviewUrl?: Maybe<Scalars['String']['output']>;
};

export type AppleAppIdentifier = {
  __typename?: 'AppleAppIdentifier';
  account: Account;
  appleTeam?: Maybe<AppleTeam>;
  bundleIdentifier: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  parentAppleAppIdentifier?: Maybe<AppleAppIdentifier>;
};

export type AppleAppIdentifierInput = {
  appleTeamId?: InputMaybe<Scalars['ID']['input']>;
  bundleIdentifier: Scalars['String']['input'];
  parentAppleAppId?: InputMaybe<Scalars['ID']['input']>;
};

export type AppleAppIdentifierMutation = {
  __typename?: 'AppleAppIdentifierMutation';
  /** Create an Identifier for an iOS App */
  createAppleAppIdentifier: AppleAppIdentifier;
};


export type AppleAppIdentifierMutation_CreateAppleAppIdentifierArgs = {
  accountId: Scalars['ID']['input'];
  appleAppIdentifierInput: AppleAppIdentifierInput;
};

export type AppleDevice = {
  __typename?: 'AppleDevice';
  account: Account;
  appleTeam: AppleTeam;
  createdAt: Scalars['DateTime']['output'];
  deviceClass?: Maybe<AppleDeviceClass>;
  enabled?: Maybe<Scalars['Boolean']['output']>;
  id: Scalars['ID']['output'];
  identifier: Scalars['String']['output'];
  model?: Maybe<Scalars['String']['output']>;
  name?: Maybe<Scalars['String']['output']>;
  softwareVersion?: Maybe<Scalars['String']['output']>;
};

export enum AppleDeviceClass {
  Ipad = 'IPAD',
  Iphone = 'IPHONE',
  Mac = 'MAC',
  Unknown = 'UNKNOWN'
}

export type AppleDeviceFilterInput = {
  appleTeamIdentifier?: InputMaybe<Scalars['String']['input']>;
  class?: InputMaybe<AppleDeviceClass>;
  identifier?: InputMaybe<Scalars['String']['input']>;
};

export type AppleDeviceInput = {
  appleTeamId: Scalars['ID']['input'];
  deviceClass?: InputMaybe<AppleDeviceClass>;
  enabled?: InputMaybe<Scalars['Boolean']['input']>;
  identifier: Scalars['String']['input'];
  model?: InputMaybe<Scalars['String']['input']>;
  name?: InputMaybe<Scalars['String']['input']>;
  softwareVersion?: InputMaybe<Scalars['String']['input']>;
};

export type AppleDeviceMutation = {
  __typename?: 'AppleDeviceMutation';
  /** Create an Apple Device */
  createAppleDevice: AppleDevice;
  /** Delete an Apple Device */
  deleteAppleDevice: DeleteAppleDeviceResult;
  /** Update an Apple Device */
  updateAppleDevice: AppleDevice;
};


export type AppleDeviceMutation_CreateAppleDeviceArgs = {
  accountId: Scalars['ID']['input'];
  appleDeviceInput: AppleDeviceInput;
};


export type AppleDeviceMutation_DeleteAppleDeviceArgs = {
  id: Scalars['ID']['input'];
};


export type AppleDeviceMutation_UpdateAppleDeviceArgs = {
  appleDeviceUpdateInput: AppleDeviceUpdateInput;
  id: Scalars['ID']['input'];
};

export type AppleDeviceRegistrationRequest = {
  __typename?: 'AppleDeviceRegistrationRequest';
  account: Account;
  appleTeam: AppleTeam;
  closedAt?: Maybe<Scalars['DateTime']['output']>;
  id: Scalars['ID']['output'];
  /** Device that satisfied this request, including when enrollment matched a pre-existing device. */
  resolvedAppleDevice?: Maybe<AppleDevice>;
  /** Workflow job waiting for registration review when this request was created from a workflow run. */
  workflowJob?: Maybe<WorkflowJob>;
};

export type AppleDeviceRegistrationRequestMutation = {
  __typename?: 'AppleDeviceRegistrationRequestMutation';
  /**
   * Create an Apple Device registration request.
   * Pass singleUse to create a fresh request that closes after the first device is registered.
   */
  createAppleDeviceRegistrationRequest: AppleDeviceRegistrationRequest;
};


export type AppleDeviceRegistrationRequestMutation_CreateAppleDeviceRegistrationRequestArgs = {
  accountId: Scalars['ID']['input'];
  appleTeamId: Scalars['ID']['input'];
  singleUse?: InputMaybe<Scalars['Boolean']['input']>;
};

/** Publicly visible data for an AppleDeviceRegistrationRequest. */
export type AppleDeviceRegistrationRequestPublicData = {
  __typename?: 'AppleDeviceRegistrationRequestPublicData';
  id: Scalars['ID']['output'];
};

export type AppleDeviceRegistrationRequestPublicDataQuery = {
  __typename?: 'AppleDeviceRegistrationRequestPublicDataQuery';
  /** Get AppleDeviceRegistrationRequest public data by ID */
  byId?: Maybe<AppleDeviceRegistrationRequestPublicData>;
};


export type AppleDeviceRegistrationRequestPublicDataQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type AppleDeviceRegistrationRequestQuery = {
  __typename?: 'AppleDeviceRegistrationRequestQuery';
  byId: AppleDeviceRegistrationRequest;
};


export type AppleDeviceRegistrationRequestQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type AppleDeviceUpdateInput = {
  name?: InputMaybe<Scalars['String']['input']>;
};

export type AppleDistributionCertificate = {
  __typename?: 'AppleDistributionCertificate';
  account: Account;
  appleTeam?: Maybe<AppleTeam>;
  certificateP12?: Maybe<Scalars['String']['output']>;
  certificatePassword?: Maybe<Scalars['String']['output']>;
  certificatePrivateSigningKey?: Maybe<Scalars['String']['output']>;
  createdAt: Scalars['DateTime']['output'];
  developerPortalIdentifier?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  iosAppBuildCredentialsList: Array<IosAppBuildCredentials>;
  serialNumber: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
  validityNotAfter: Scalars['DateTime']['output'];
  validityNotBefore: Scalars['DateTime']['output'];
};

export type AppleDistributionCertificateInput = {
  appleTeamId?: InputMaybe<Scalars['ID']['input']>;
  certP12: Scalars['String']['input'];
  certPassword: Scalars['String']['input'];
  certPrivateSigningKey?: InputMaybe<Scalars['String']['input']>;
  developerPortalIdentifier?: InputMaybe<Scalars['String']['input']>;
};

export type AppleDistributionCertificateMutation = {
  __typename?: 'AppleDistributionCertificateMutation';
  /** Create a Distribution Certificate */
  createAppleDistributionCertificate?: Maybe<AppleDistributionCertificate>;
  /** Delete a Distribution Certificate */
  deleteAppleDistributionCertificate: DeleteAppleDistributionCertificateResult;
};


export type AppleDistributionCertificateMutation_CreateAppleDistributionCertificateArgs = {
  accountId: Scalars['ID']['input'];
  appleDistributionCertificateInput: AppleDistributionCertificateInput;
};


export type AppleDistributionCertificateMutation_DeleteAppleDistributionCertificateArgs = {
  id: Scalars['ID']['input'];
};

export type AppleDistributionCertificateQuery = {
  __typename?: 'AppleDistributionCertificateQuery';
  byId: AppleDistributionCertificate;
};


export type AppleDistributionCertificateQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type AppleProvisioningProfile = {
  __typename?: 'AppleProvisioningProfile';
  account: Account;
  appleAppIdentifier: AppleAppIdentifier;
  appleDevices: Array<AppleDevice>;
  appleTeam?: Maybe<AppleTeam>;
  appleUUID: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  developerPortalIdentifier?: Maybe<Scalars['String']['output']>;
  expiration: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  provisioningProfile?: Maybe<Scalars['String']['output']>;
  status: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type AppleProvisioningProfileInput = {
  appleProvisioningProfile: Scalars['String']['input'];
  developerPortalIdentifier?: InputMaybe<Scalars['String']['input']>;
};

export type AppleProvisioningProfileMutation = {
  __typename?: 'AppleProvisioningProfileMutation';
  /** Create a Provisioning Profile */
  createAppleProvisioningProfile: AppleProvisioningProfile;
  /** Delete a Provisioning Profile */
  deleteAppleProvisioningProfile: DeleteAppleProvisioningProfileResult;
  /** Delete Provisioning Profiles */
  deleteAppleProvisioningProfiles: Array<DeleteAppleProvisioningProfileResult>;
  /** Update a Provisioning Profile */
  updateAppleProvisioningProfile: AppleProvisioningProfile;
};


export type AppleProvisioningProfileMutation_CreateAppleProvisioningProfileArgs = {
  accountId: Scalars['ID']['input'];
  appleAppIdentifierId: Scalars['ID']['input'];
  appleProvisioningProfileInput: AppleProvisioningProfileInput;
};


export type AppleProvisioningProfileMutation_DeleteAppleProvisioningProfileArgs = {
  id: Scalars['ID']['input'];
};


export type AppleProvisioningProfileMutation_DeleteAppleProvisioningProfilesArgs = {
  ids: Array<Scalars['ID']['input']>;
};


export type AppleProvisioningProfileMutation_UpdateAppleProvisioningProfileArgs = {
  appleProvisioningProfileInput: AppleProvisioningProfileInput;
  id: Scalars['ID']['input'];
};

export type AppleProvisioningProfileQuery = {
  __typename?: 'AppleProvisioningProfileQuery';
  byId: AppleProvisioningProfile;
};


export type AppleProvisioningProfileQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type ApplePushKey = {
  __typename?: 'ApplePushKey';
  account: Account;
  appleTeam?: Maybe<AppleTeam>;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  iosAppCredentialsList: Array<IosAppCredentials>;
  keyIdentifier: Scalars['String']['output'];
  keyP8: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type ApplePushKeyInput = {
  appleTeamId: Scalars['ID']['input'];
  keyIdentifier: Scalars['String']['input'];
  keyP8: Scalars['String']['input'];
};

export type ApplePushKeyMutation = {
  __typename?: 'ApplePushKeyMutation';
  /** Create an Apple Push Notification key */
  createApplePushKey: ApplePushKey;
  /** Delete an Apple Push Notification key */
  deleteApplePushKey: DeleteApplePushKeyResult;
};


export type ApplePushKeyMutation_CreateApplePushKeyArgs = {
  accountId: Scalars['ID']['input'];
  applePushKeyInput: ApplePushKeyInput;
};


export type ApplePushKeyMutation_DeleteApplePushKeyArgs = {
  id: Scalars['ID']['input'];
};

export type AppleTeam = {
  __typename?: 'AppleTeam';
  account: Account;
  appleAppIdentifiers: Array<AppleAppIdentifier>;
  appleDevices: Array<AppleDevice>;
  appleDistributionCertificates: Array<AppleDistributionCertificate>;
  appleProvisioningProfiles: Array<AppleProvisioningProfile>;
  applePushKeys: Array<ApplePushKey>;
  appleTeamIdentifier: Scalars['String']['output'];
  appleTeamName?: Maybe<Scalars['String']['output']>;
  appleTeamType?: Maybe<AppleTeamType>;
  id: Scalars['ID']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
};


export type AppleTeam_AppleAppIdentifiersArgs = {
  bundleIdentifier?: InputMaybe<Scalars['String']['input']>;
};


export type AppleTeam_AppleDevicesArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  offset?: InputMaybe<Scalars['Int']['input']>;
};


export type AppleTeam_AppleProvisioningProfilesArgs = {
  appleAppIdentifierId?: InputMaybe<Scalars['ID']['input']>;
};

export type AppleTeamFilterInput = {
  appleTeamIdentifier?: InputMaybe<Scalars['String']['input']>;
};

export type AppleTeamInput = {
  appleTeamIdentifier: Scalars['String']['input'];
  appleTeamName?: InputMaybe<Scalars['String']['input']>;
  appleTeamType?: InputMaybe<AppleTeamType>;
};

export type AppleTeamMutation = {
  __typename?: 'AppleTeamMutation';
  /** Create an Apple Team */
  createAppleTeam: AppleTeam;
  /** Delete an Apple Team in the background */
  scheduleAppleTeamDeletion: BackgroundJobReceipt;
  /** Update an Apple Team */
  updateAppleTeam: AppleTeam;
};


export type AppleTeamMutation_CreateAppleTeamArgs = {
  accountId: Scalars['ID']['input'];
  appleTeamInput: AppleTeamInput;
};


export type AppleTeamMutation_ScheduleAppleTeamDeletionArgs = {
  id: Scalars['ID']['input'];
};


export type AppleTeamMutation_UpdateAppleTeamArgs = {
  appleTeamUpdateInput: AppleTeamUpdateInput;
  id: Scalars['ID']['input'];
};

export type AppleTeamQuery = {
  __typename?: 'AppleTeamQuery';
  byAppleTeamIdentifier?: Maybe<AppleTeam>;
};


export type AppleTeamQuery_ByAppleTeamIdentifierArgs = {
  accountId: Scalars['ID']['input'];
  identifier: Scalars['String']['input'];
};

export enum AppleTeamType {
  CompanyOrOrganization = 'COMPANY_OR_ORGANIZATION',
  Individual = 'INDIVIDUAL',
  InHouse = 'IN_HOUSE'
}

export type AppleTeamUpdateInput = {
  appleTeamName?: InputMaybe<Scalars['String']['input']>;
  appleTeamType?: InputMaybe<AppleTeamType>;
};

export type ArgentRunSessionRemoteConfig = {
  __typename?: 'ArgentRunSessionRemoteConfig';
  /**
   * Fingerprint of the reverse-tunnel server key for the client to pin. Null when
   * the session does not use local egress.
   */
  egressFingerprint?: Maybe<Scalars['String']['output']>;
  /**
   * Loopback port on the device host that the local egress client must serve
   * through the tunnel. Null when the session does not use local egress.
   */
  egressPort?: Maybe<Scalars['Int']['output']>;
  /**
   * Secret the local egress client presents to the reverse-tunnel endpoint. Null
   * when the session does not use local egress.
   */
  egressToken?: Maybe<Scalars['String']['output']>;
  /**
   * Reverse-tunnel endpoint the local egress client connects to. Null when the
   * session does not use local egress.
   */
  egressUrl?: Maybe<Scalars['String']['output']>;
  /** URL of the preview server, for reaching its API rather than its page. */
  previewApiUrl?: Maybe<Scalars['String']['output']>;
  toolsAuthToken?: Maybe<Scalars['String']['output']>;
  toolsUrl: Scalars['String']['output'];
  /** Session token gating the web preview. Null when the preview runs ungated. */
  webPreviewToken?: Maybe<Scalars['String']['output']>;
  /**
   * URL of the web preview surface for the session. Null when a web preview is
   * not available for the session.
   */
  webPreviewUrl?: Maybe<Scalars['String']['output']>;
};

export type AscApiKeyInput = {
  /** Omit for individual (user-scoped) keys, which have no issuer ID. */
  issuerIdentifier?: InputMaybe<Scalars['String']['input']>;
  keyIdentifier: Scalars['String']['input'];
  keyP8: Scalars['String']['input'];
};

export type Asset = {
  __typename?: 'Asset';
  contentType: Scalars['String']['output'];
  fileSHA256: Scalars['String']['output'];
  fileSize: Scalars['Int']['output'];
  finalFileSize?: Maybe<Scalars['Int']['output']>;
  id: Scalars['ID']['output'];
  storageKey: Scalars['String']['output'];
};

export type AssetMapGroup = {
  android?: InputMaybe<AssetMapSourceInput>;
  ios?: InputMaybe<AssetMapSourceInput>;
  web?: InputMaybe<AssetMapSourceInput>;
};

export type AssetMapSourceInput = {
  bucketKey?: InputMaybe<Scalars['String']['input']>;
  type?: InputMaybe<AssetMapSourceType>;
};

export enum AssetMapSourceType {
  Gcs = 'GCS'
}

export type AssetMetadataResult = {
  __typename?: 'AssetMetadataResult';
  status: AssetMetadataStatus;
  storageKey: Scalars['String']['output'];
};

export enum AssetMetadataStatus {
  DoesNotExist = 'DOES_NOT_EXIST',
  Exists = 'EXISTS'
}

export type AssetMutation = {
  __typename?: 'AssetMutation';
  /**
   * Returns an array of specifications for upload. Each URL is valid for an hour.
   * The content type of the asset you wish to upload must be specified.
   */
  getSignedAssetUploadSpecifications: GetSignedAssetUploadSpecificationsResult;
};


export type AssetMutation_GetSignedAssetUploadSpecificationsArgs = {
  assetContentTypes: Array<InputMaybe<Scalars['String']['input']>>;
};

/** Check to see if assets with given storageKeys exist */
export type AssetQuery = {
  __typename?: 'AssetQuery';
  byStorageKeys: Array<Asset>;
  metadata: Array<AssetMetadataResult>;
  signedUrls: Array<AssetSignedUrlResult>;
};


/** Check to see if assets with given storageKeys exist */
export type AssetQuery_ByStorageKeysArgs = {
  storageKeys: Array<Scalars['String']['input']>;
};


/** Check to see if assets with given storageKeys exist */
export type AssetQuery_MetadataArgs = {
  storageKeys: Array<Scalars['String']['input']>;
};


/** Check to see if assets with given storageKeys exist */
export type AssetQuery_SignedUrlsArgs = {
  storageKeys: Array<Scalars['String']['input']>;
  updateId: Scalars['ID']['input'];
};

export type AssetSignedUrlResult = {
  __typename?: 'AssetSignedUrlResult';
  headers?: Maybe<Scalars['JSON']['output']>;
  storageKey: Scalars['String']['output'];
  url: Scalars['String']['output'];
};

export type AuditLog = {
  __typename?: 'AuditLog';
  account?: Maybe<Account>;
  actor?: Maybe<Actor>;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  metadata?: Maybe<Scalars['JSONObject']['output']>;
  targetEntityId: Scalars['ID']['output'];
  targetEntityMutationType: TargetEntityMutationType;
  targetEntityTypeName: EntityTypeName;
  targetEntityTypePublicName: Scalars['String']['output'];
  websiteMessage: Scalars['String']['output'];
};

export type AuditLogConnection = {
  __typename?: 'AuditLogConnection';
  edges: Array<AuditLogEdge>;
  pageInfo: PageInfo;
};

export type AuditLogEdge = {
  __typename?: 'AuditLogEdge';
  cursor: Scalars['String']['output'];
  node: AuditLog;
};

export type AuditLogExportInput = {
  accountId: Scalars['ID']['input'];
  createdAfter: Scalars['String']['input'];
  createdBefore: Scalars['String']['input'];
  format: AuditLogsExportFormat;
  targetEntityMutationType?: InputMaybe<Array<TargetEntityMutationType>>;
  targetEntityTypeName?: InputMaybe<Array<EntityTypeName>>;
};

export type AuditLogFilterInput = {
  entityTypes?: InputMaybe<Array<EntityTypeName>>;
  mutationTypes?: InputMaybe<Array<TargetEntityMutationType>>;
};

export type AuditLogMutation = {
  __typename?: 'AuditLogMutation';
  /** Exports Audit Logs for an account. Returns the ID of the background job receipt. Use BackgroundJobReceiptQuery to get the status of the job. */
  exportAuditLogs: BackgroundJobReceipt;
};


export type AuditLogMutation_ExportAuditLogsArgs = {
  exportInput: AuditLogExportInput;
};

export type AuditLogQuery = {
  __typename?: 'AuditLogQuery';
  /** Audit logs for account */
  byId: AuditLog;
  typeNamesMap: Array<LogNameTypeMapping>;
};


export type AuditLogQuery_ByIdArgs = {
  auditLogId: Scalars['ID']['input'];
};

export enum AuditLogsExportFormat {
  Csv = 'CSV',
  Json = 'JSON',
  Jsonl = 'JSONL'
}

export enum AuthProtocolType {
  Oidc = 'OIDC'
}

export enum AuthProviderIdentifier {
  AmazonFederate = 'AMAZON_FEDERATE',
  Generic = 'GENERIC',
  GoogleWs = 'GOOGLE_WS',
  MsEntraId = 'MS_ENTRA_ID',
  Okta = 'OKTA',
  OneLogin = 'ONE_LOGIN',
  Rippling = 'RIPPLING',
  StubIdp = 'STUB_IDP'
}

export type AverageAssetMetrics = {
  __typename?: 'AverageAssetMetrics';
  averageDownloadSizeBytes: Scalars['Int']['output'];
  baseUpdate?: Maybe<Update>;
  baseUpdateDownloadUrl?: Maybe<Scalars['String']['output']>;
  baseUpdateId?: Maybe<Scalars['ID']['output']>;
  count: Scalars['Int']['output'];
  storageKey: Scalars['String']['output'];
};

export type BackgroundJobReceipt = {
  __typename?: 'BackgroundJobReceipt';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  errorCode?: Maybe<Scalars['String']['output']>;
  errorMessage?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  resultData?: Maybe<Scalars['JSONObject']['output']>;
  resultId?: Maybe<Scalars['ID']['output']>;
  resultType: BackgroundJobResultType;
  state: BackgroundJobState;
  tries: Scalars['Int']['output'];
  updatedAt: Scalars['DateTime']['output'];
  willRetry: Scalars['Boolean']['output'];
};

export type BackgroundJobReceiptQuery = {
  __typename?: 'BackgroundJobReceiptQuery';
  /** Look up background job receipt by ID */
  byId: BackgroundJobReceipt;
};


export type BackgroundJobReceiptQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export enum BackgroundJobResultType {
  AuditLogsExport = 'AUDIT_LOGS_EXPORT',
  GithubBuild = 'GITHUB_BUILD',
  UserAuditLogsExport = 'USER_AUDIT_LOGS_EXPORT',
  Void = 'VOID',
  WorkflowsInsightsExport = 'WORKFLOWS_INSIGHTS_EXPORT'
}

export enum BackgroundJobState {
  Failure = 'FAILURE',
  InProgress = 'IN_PROGRESS',
  Queued = 'QUEUED',
  Success = 'SUCCESS'
}

export type BeginSupabaseOAuthInput = {
  accountId: Scalars['ID']['input'];
};

export type Billing = {
  __typename?: 'Billing';
  /** History of invoices */
  charges?: Maybe<Array<Maybe<Charge>>>;
  id: Scalars['ID']['output'];
  subscription?: Maybe<SubscriptionDetails>;
};

export type BillingPeriod = {
  __typename?: 'BillingPeriod';
  anchor: Scalars['DateTime']['output'];
  end: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  start: Scalars['DateTime']['output'];
};

export type BranchFilterInput = {
  searchTerm?: InputMaybe<Scalars['String']['input']>;
};

export type BranchQuery = {
  __typename?: 'BranchQuery';
  /** Query a Branch by ID */
  byId: UpdateBranch;
};


export type BranchQuery_ByIdArgs = {
  branchId: Scalars['ID']['input'];
};

export type BrownfieldArtifact = {
  __typename?: 'BrownfieldArtifact';
  bundleName: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  downloadUrl?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  platform: AppPlatform;
  sizeBytes?: Maybe<Scalars['Int']['output']>;
  updatedAt: Scalars['DateTime']['output'];
  version: Scalars['String']['output'];
};

export type BrownfieldArtifactEdge = {
  __typename?: 'BrownfieldArtifactEdge';
  cursor: Scalars['String']['output'];
  node: BrownfieldArtifact;
};

export type BrownfieldArtifactFilterInput = {
  bundleName?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<AppPlatform>;
  version?: InputMaybe<Scalars['String']['input']>;
};

export type BrownfieldArtifactsConnection = {
  __typename?: 'BrownfieldArtifactsConnection';
  edges: Array<BrownfieldArtifactEdge>;
  pageInfo: PageInfo;
};

/** Represents an EAS Build */
export type Build = ActivityTimelineProjectActivity & BuildOrBuildJob & {
  __typename?: 'Build';
  activityTimestamp: Scalars['DateTime']['output'];
  actor?: Maybe<Actor>;
  app: App;
  appBuildVersion?: Maybe<Scalars['String']['output']>;
  appIdentifier?: Maybe<Scalars['String']['output']>;
  appVersion?: Maybe<Scalars['String']['output']>;
  artifacts?: Maybe<BuildArtifacts>;
  buildMode?: Maybe<BuildMode>;
  buildProfile?: Maybe<Scalars['String']['output']>;
  /** The tool that built the project when the build job set a builder. A build re-signed from such a build keeps the value. Null otherwise. */
  builder?: Maybe<BuildBuilder>;
  canRetry: Scalars['Boolean']['output'];
  cancelingActor?: Maybe<Actor>;
  /** @deprecated Use 'updateChannel' field instead. */
  channel?: Maybe<Scalars['String']['output']>;
  childBuild?: Maybe<Build>;
  cliVersion?: Maybe<Scalars['String']['output']>;
  completedAt?: Maybe<Scalars['DateTime']['output']>;
  createdAt: Scalars['DateTime']['output'];
  customNodeVersion?: Maybe<Scalars['String']['output']>;
  customWorkflowName?: Maybe<Scalars['String']['output']>;
  deployment?: Maybe<Deployment>;
  developmentClient?: Maybe<Scalars['Boolean']['output']>;
  distribution?: Maybe<DistributionType>;
  embeddedUpdate?: Maybe<EmbeddedUpdate>;
  enqueuedAt?: Maybe<Scalars['DateTime']['output']>;
  error?: Maybe<BuildError>;
  /** @deprecated Build wait estimates are no longer available. This field returns null. */
  estimatedWaitTimeLeftSeconds?: Maybe<Scalars['Int']['output']>;
  expirationDate?: Maybe<Scalars['DateTime']['output']>;
  fingerprint?: Maybe<Fingerprint>;
  gitCommitHash?: Maybe<Scalars['String']['output']>;
  gitCommitMessage?: Maybe<Scalars['String']['output']>;
  gitRef?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  /** @deprecated Build queue position is no longer available. This field returns null. */
  initialQueuePosition?: Maybe<Scalars['Int']['output']>;
  initiatingActor?: Maybe<Actor>;
  iosEnterpriseProvisioning?: Maybe<BuildIosEnterpriseProvisioning>;
  isForIosSimulator: Scalars['Boolean']['output'];
  isGitWorkingTreeDirty?: Maybe<Scalars['Boolean']['output']>;
  isWaived: Scalars['Boolean']['output'];
  logFileUrls: Array<Scalars['String']['output']>;
  /** @deprecated Use logFileUrls instead */
  logFiles: Array<Scalars['String']['output']>;
  maxBuildTimeSeconds: Scalars['Int']['output'];
  /** Retry time starts after completedAt */
  maxRetryTimeMinutes?: Maybe<Scalars['Int']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  metrics?: Maybe<BuildMetrics>;
  parentBuild?: Maybe<Build>;
  platform: AppPlatform;
  priority: BuildPriority;
  /** @deprecated Use app field instead */
  project: Project;
  projectMetadataFileUrl?: Maybe<Scalars['String']['output']>;
  projectRootDirectory?: Maybe<Scalars['String']['output']>;
  provisioningStartedAt?: Maybe<Scalars['DateTime']['output']>;
  /** @deprecated Build queue position is no longer available. This field returns null. */
  queuePosition?: Maybe<Scalars['Int']['output']>;
  reactNativeVersion?: Maybe<Scalars['String']['output']>;
  releaseChannel?: Maybe<Scalars['String']['output']>;
  requiredPackageManager?: Maybe<Scalars['String']['output']>;
  resolvedEnvironment?: Maybe<Scalars['EnvironmentVariableEnvironment']['output']>;
  resolvedImage?: Maybe<Scalars['String']['output']>;
  /**
   * The builder resource class requested by the developer
   * @deprecated Use resourceClassDisplayName instead
   */
  resourceClass: BuildResourceClass;
  /** String describing the resource class used to run the build */
  resourceClassDisplayName: Scalars['String']['output'];
  retryDisabledReason?: Maybe<BuildRetryDisabledReason>;
  runFromCI?: Maybe<Scalars['Boolean']['output']>;
  runtime?: Maybe<Runtime>;
  /** @deprecated Use 'runtime' field instead. */
  runtimeVersion?: Maybe<Scalars['String']['output']>;
  sdkVersion?: Maybe<Scalars['String']['output']>;
  /** @deprecated Use 'resolvedImage' for the concrete image the build runs on. */
  selectedImage?: Maybe<Scalars['String']['output']>;
  /** The active ssh session for this build, if any. */
  sshSession?: Maybe<TurtleSshSession>;
  status: BuildStatus;
  /**
   * The newest submissions of this build, ordered from oldest to newest. Returns at most 100
   * submissions.
   * @deprecated Use submissionsPaginated
   */
  submissions: Array<Submission>;
  /** Submissions of this build, ordered from newest to oldest. */
  submissionsPaginated: BuildSubmissionsConnection;
  updateChannel?: Maybe<UpdateChannel>;
  updatedAt: Scalars['DateTime']['output'];
  waiverType?: Maybe<EasBuildWaiverType>;
  workerStartedAt?: Maybe<Scalars['DateTime']['output']>;
  workflowJob?: Maybe<WorkflowJob>;
};


/** Represents an EAS Build */
export type Build_CanRetryArgs = {
  newMode?: InputMaybe<BuildMode>;
};


/** Represents an EAS Build */
export type Build_RetryDisabledReasonArgs = {
  newMode?: InputMaybe<BuildMode>;
};


/** Represents an EAS Build */
export type Build_SubmissionsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

export type BuildAnnotation = {
  __typename?: 'BuildAnnotation';
  authorUsername?: Maybe<Scalars['String']['output']>;
  buildPhase: Scalars['String']['output'];
  exampleBuildLog?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  internalNotes?: Maybe<Scalars['String']['output']>;
  message: Scalars['String']['output'];
  regexFlags?: Maybe<Scalars['String']['output']>;
  regexString: Scalars['String']['output'];
  title: Scalars['String']['output'];
  type: BuildAnnotationType;
};

export type BuildAnnotationDataInput = {
  buildPhase: Scalars['String']['input'];
  exampleBuildLog?: InputMaybe<Scalars['String']['input']>;
  internalNotes?: InputMaybe<Scalars['String']['input']>;
  message: Scalars['String']['input'];
  regexFlags?: InputMaybe<Scalars['String']['input']>;
  regexString: Scalars['String']['input'];
  title: Scalars['String']['input'];
  type: BuildAnnotationType;
};

export type BuildAnnotationFiltersInput = {
  buildPhases: Array<Scalars['String']['input']>;
};

export type BuildAnnotationMutation = {
  __typename?: 'BuildAnnotationMutation';
  /** Create a Build Annotation */
  createBuildAnnotation: BuildAnnotation;
  /** Delete a Build Annotation */
  deleteBuildAnnotation: DeleteBuildAnnotationResult;
  /** Update a Build Annotation */
  updateBuildAnnotation: BuildAnnotation;
};


export type BuildAnnotationMutation_CreateBuildAnnotationArgs = {
  buildAnnotationData: BuildAnnotationDataInput;
};


export type BuildAnnotationMutation_DeleteBuildAnnotationArgs = {
  buildAnnotationId: Scalars['ID']['input'];
};


export type BuildAnnotationMutation_UpdateBuildAnnotationArgs = {
  buildAnnotationData: BuildAnnotationDataInput;
  buildAnnotationId: Scalars['ID']['input'];
};

export enum BuildAnnotationType {
  Error = 'ERROR',
  Info = 'INFO',
  Warning = 'WARNING'
}

export type BuildAnnotationsQuery = {
  __typename?: 'BuildAnnotationsQuery';
  /** View build annotations */
  all: Array<BuildAnnotation>;
  /** Find a build annotation by ID */
  byId: BuildAnnotation;
};


export type BuildAnnotationsQuery_AllArgs = {
  filters?: InputMaybe<BuildAnnotationFiltersInput>;
};


export type BuildAnnotationsQuery_ByIdArgs = {
  buildAnnotationId: Scalars['ID']['input'];
};

export type BuildArtifacts = {
  __typename?: 'BuildArtifacts';
  applicationArchiveUrl?: Maybe<Scalars['String']['output']>;
  buildArtifactsUrl?: Maybe<Scalars['String']['output']>;
  buildUrl?: Maybe<Scalars['String']['output']>;
  xcodeBuildLogsUrl?: Maybe<Scalars['String']['output']>;
};

export enum BuildBuilder {
  Gradle = 'GRADLE',
  Xcode = 'XCODE'
}

export type BuildCacheInput = {
  clear?: InputMaybe<Scalars['Boolean']['input']>;
  disabled?: InputMaybe<Scalars['Boolean']['input']>;
  key?: InputMaybe<Scalars['String']['input']>;
  paths?: InputMaybe<Array<Scalars['String']['input']>>;
};

export enum BuildCredentialsSource {
  Local = 'LOCAL',
  Remote = 'REMOTE'
}

export type BuildError = {
  __typename?: 'BuildError';
  buildPhase?: Maybe<BuildPhase>;
  docsUrl?: Maybe<Scalars['String']['output']>;
  errorCode: Scalars['String']['output'];
  message: Scalars['String']['output'];
};

export type BuildFilter = {
  appBuildVersion?: InputMaybe<Scalars['String']['input']>;
  appIdentifier?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  buildProfile?: InputMaybe<Scalars['String']['input']>;
  channel?: InputMaybe<Scalars['String']['input']>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  distribution?: InputMaybe<DistributionType>;
  fingerprintHash?: InputMaybe<Scalars['String']['input']>;
  gitCommitHash?: InputMaybe<Scalars['String']['input']>;
  hasFingerprint?: InputMaybe<Scalars['Boolean']['input']>;
  platform?: InputMaybe<AppPlatform>;
  runtimeVersion?: InputMaybe<Scalars['String']['input']>;
  sdkVersion?: InputMaybe<Scalars['String']['input']>;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
  status?: InputMaybe<BuildStatus>;
};

export type BuildFilterInput = {
  buildModes?: InputMaybe<Array<BuildMode>>;
  buildProfile?: InputMaybe<Scalars['String']['input']>;
  channel?: InputMaybe<Scalars['String']['input']>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  distributions?: InputMaybe<Array<DistributionType>>;
  expired?: InputMaybe<Scalars['Boolean']['input']>;
  fingerprintHash?: InputMaybe<Scalars['String']['input']>;
  hasFingerprint?: InputMaybe<Scalars['Boolean']['input']>;
  platforms?: InputMaybe<Array<AppPlatform>>;
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  runtimeVersion?: InputMaybe<Scalars['String']['input']>;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
  statuses?: InputMaybe<Array<BuildStatus>>;
};

export enum BuildIosEnterpriseProvisioning {
  Adhoc = 'ADHOC',
  Universal = 'UNIVERSAL'
}

export type BuildLimitThresholdExceededMetadata = {
  __typename?: 'BuildLimitThresholdExceededMetadata';
  account: Account;
  thresholdsExceeded: Array<NotificationThresholdExceeded>;
};

export enum BuildLimitThresholdExceededMetadataType {
  Ios = 'IOS',
  Total = 'TOTAL'
}

export type BuildMetadataInput = {
  appBuildVersion?: InputMaybe<Scalars['String']['input']>;
  appIdentifier?: InputMaybe<Scalars['String']['input']>;
  appName?: InputMaybe<Scalars['String']['input']>;
  appVersion?: InputMaybe<Scalars['String']['input']>;
  buildProfile?: InputMaybe<Scalars['String']['input']>;
  channel?: InputMaybe<Scalars['String']['input']>;
  cliVersion?: InputMaybe<Scalars['String']['input']>;
  credentialsSource?: InputMaybe<BuildCredentialsSource>;
  customNodeVersion?: InputMaybe<Scalars['String']['input']>;
  customWorkflowName?: InputMaybe<Scalars['String']['input']>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  distribution?: InputMaybe<DistributionType>;
  environment?: InputMaybe<Scalars['String']['input']>;
  expoPackageVersion?: InputMaybe<Scalars['String']['input']>;
  fingerprintHash?: InputMaybe<Scalars['String']['input']>;
  fingerprintSource?: InputMaybe<FingerprintSourceInput>;
  gitCommitHash?: InputMaybe<Scalars['String']['input']>;
  gitCommitMessage?: InputMaybe<Scalars['String']['input']>;
  iosEnterpriseProvisioning?: InputMaybe<BuildIosEnterpriseProvisioning>;
  isGitWorkingTreeDirty?: InputMaybe<Scalars['Boolean']['input']>;
  message?: InputMaybe<Scalars['String']['input']>;
  projectMetadataFile?: InputMaybe<ProjectMetadataFileInput>;
  reactNativeVersion?: InputMaybe<Scalars['String']['input']>;
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  requiredPackageManager?: InputMaybe<Scalars['String']['input']>;
  runFromCI?: InputMaybe<Scalars['Boolean']['input']>;
  runWithNoWaitFlag?: InputMaybe<Scalars['Boolean']['input']>;
  runtimeVersion?: InputMaybe<Scalars['String']['input']>;
  sdkVersion?: InputMaybe<Scalars['String']['input']>;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
  trackingContext?: InputMaybe<Scalars['JSONObject']['input']>;
  username?: InputMaybe<Scalars['String']['input']>;
  workflow?: InputMaybe<BuildWorkflow>;
};

export type BuildMetrics = {
  __typename?: 'BuildMetrics';
  buildDuration?: Maybe<Scalars['Int']['output']>;
  buildQueueTime?: Maybe<Scalars['Int']['output']>;
  buildWaitTime?: Maybe<Scalars['Int']['output']>;
};

export enum BuildMode {
  Build = 'BUILD',
  Custom = 'CUSTOM',
  Local = 'LOCAL',
  Repack = 'REPACK',
  Resign = 'RESIGN'
}

export type BuildMutation = {
  __typename?: 'BuildMutation';
  /**
   * Cancel an EAS Build build
   * @deprecated Use cancelBuild instead
   */
  cancel: Build;
  /** Cancel an EAS Build build */
  cancelBuild: Build;
  /** Create an Android build */
  createAndroidBuild: CreateBuildResult;
  /** Create an iOS build */
  createIosBuild: CreateBuildResult;
  /** Create a local build */
  createLocalBuild: CreateBuildResult;
  /** Delete an EAS Build build */
  deleteBuild: Build;
  /** Retry an Android EAS Build */
  retryAndroidBuild: Build;
  /** Retry an iOS EAS Build */
  retryIosBuild: Build;
  /** Update metadata for EAS Build build */
  updateBuildMetadata: Build;
};


export type BuildMutation_CancelBuildArgs = {
  buildId: Scalars['ID']['input'];
};


export type BuildMutation_CreateAndroidBuildArgs = {
  appId: Scalars['ID']['input'];
  buildParams?: InputMaybe<BuildParamsInput>;
  job: AndroidJobInput;
  metadata?: InputMaybe<BuildMetadataInput>;
};


export type BuildMutation_CreateIosBuildArgs = {
  appId: Scalars['ID']['input'];
  buildParams?: InputMaybe<BuildParamsInput>;
  job: IosJobInput;
  metadata?: InputMaybe<BuildMetadataInput>;
};


export type BuildMutation_CreateLocalBuildArgs = {
  appId: Scalars['ID']['input'];
  artifactSource: LocalBuildArchiveSourceInput;
  job: LocalBuildJobInput;
  metadata?: InputMaybe<BuildMetadataInput>;
};


export type BuildMutation_DeleteBuildArgs = {
  buildId: Scalars['ID']['input'];
};


export type BuildMutation_RetryAndroidBuildArgs = {
  buildId: Scalars['ID']['input'];
  jobOverrides?: InputMaybe<AndroidJobOverridesInput>;
};


export type BuildMutation_RetryIosBuildArgs = {
  buildId: Scalars['ID']['input'];
  jobOverrides?: InputMaybe<IosJobOverridesInput>;
};


export type BuildMutation_UpdateBuildMetadataArgs = {
  buildId: Scalars['ID']['input'];
  metadata: BuildMetadataInput;
};

export type BuildOrBuildJob = {
  id: Scalars['ID']['output'];
};

export type BuildParamsInput = {
  /**
   * The role of the EXPO_TOKEN that the build gets. The caller must have at least this role on the
   * account, or the mutation fails. Without it, the token has the default permissions.
   */
  expoTokenRole?: InputMaybe<JobExpoTokenRole>;
  reactNativeVersion?: InputMaybe<Scalars['String']['input']>;
  resourceClass: BuildResourceClass;
  sdkVersion?: InputMaybe<Scalars['String']['input']>;
};

export enum BuildPhase {
  BuilderInfo = 'BUILDER_INFO',
  CacheStats = 'CACHE_STATS',
  CalculateExpoUpdatesRuntimeVersion = 'CALCULATE_EXPO_UPDATES_RUNTIME_VERSION',
  CleanUpCredentials = 'CLEAN_UP_CREDENTIALS',
  CompleteBuild = 'COMPLETE_BUILD',
  CompleteJob = 'COMPLETE_JOB',
  ConfigureAndroidVersion = 'CONFIGURE_ANDROID_VERSION',
  ConfigureExpoUpdates = 'CONFIGURE_EXPO_UPDATES',
  ConfigureXcodeProject = 'CONFIGURE_XCODE_PROJECT',
  Custom = 'CUSTOM',
  DownloadApplicationArchive = 'DOWNLOAD_APPLICATION_ARCHIVE',
  EagerBundle = 'EAGER_BUNDLE',
  EasBuildInternal = 'EAS_BUILD_INTERNAL',
  FailBuild = 'FAIL_BUILD',
  FixGradlew = 'FIX_GRADLEW',
  GradleBuildProfile = 'GRADLE_BUILD_PROFILE',
  InstallCustomTools = 'INSTALL_CUSTOM_TOOLS',
  InstallDependencies = 'INSTALL_DEPENDENCIES',
  InstallPods = 'INSTALL_PODS',
  OnBuildCancelHook = 'ON_BUILD_CANCEL_HOOK',
  OnBuildCompleteHook = 'ON_BUILD_COMPLETE_HOOK',
  OnBuildErrorHook = 'ON_BUILD_ERROR_HOOK',
  OnBuildSuccessHook = 'ON_BUILD_SUCCESS_HOOK',
  ParseCustomWorkflowConfig = 'PARSE_CUSTOM_WORKFLOW_CONFIG',
  ParseXcactivitylog = 'PARSE_XCACTIVITYLOG',
  PostInstallHook = 'POST_INSTALL_HOOK',
  Prebuild = 'PREBUILD',
  PrepareArtifacts = 'PREPARE_ARTIFACTS',
  PrepareCredentials = 'PREPARE_CREDENTIALS',
  PrepareProject = 'PREPARE_PROJECT',
  PreInstallHook = 'PRE_INSTALL_HOOK',
  PreUploadArtifactsHook = 'PRE_UPLOAD_ARTIFACTS_HOOK',
  Queue = 'QUEUE',
  ReadAppConfig = 'READ_APP_CONFIG',
  ReadEasJson = 'READ_EAS_JSON',
  ReadPackageJson = 'READ_PACKAGE_JSON',
  RestoreCache = 'RESTORE_CACHE',
  RunExpoDoctor = 'RUN_EXPO_DOCTOR',
  RunFastlane = 'RUN_FASTLANE',
  RunGradlew = 'RUN_GRADLEW',
  SaveCache = 'SAVE_CACHE',
  SetUpBuildEnvironment = 'SET_UP_BUILD_ENVIRONMENT',
  SpinUpBuilder = 'SPIN_UP_BUILDER',
  SshSession = 'SSH_SESSION',
  StartBuild = 'START_BUILD',
  Unknown = 'UNKNOWN',
  UploadApplicationArchive = 'UPLOAD_APPLICATION_ARCHIVE',
  /** @deprecated No longer supported */
  UploadArtifacts = 'UPLOAD_ARTIFACTS',
  UploadBuildArtifacts = 'UPLOAD_BUILD_ARTIFACTS',
  UploadEmbeddedBundle = 'UPLOAD_EMBEDDED_BUNDLE'
}

export type BuildPlanCreditThresholdExceededMetadata = {
  __typename?: 'BuildPlanCreditThresholdExceededMetadata';
  account: Account;
  buildCreditUsage: Scalars['Int']['output'];
  planLimit: Scalars['Int']['output'];
  threshold: Scalars['Int']['output'];
};

export enum BuildPriority {
  High = 'HIGH',
  Normal = 'NORMAL',
  NormalPlus = 'NORMAL_PLUS'
}

/** Publicly visible data for a Build. */
export type BuildPublicData = {
  __typename?: 'BuildPublicData';
  artifacts: PublicArtifacts;
  buildMode?: Maybe<BuildMode>;
  distribution?: Maybe<DistributionType>;
  id: Scalars['ID']['output'];
  isForIosSimulator: Scalars['Boolean']['output'];
  platform: AppPlatform;
  project: ProjectPublicData;
  status: BuildStatus;
};

export type BuildPublicDataQuery = {
  __typename?: 'BuildPublicDataQuery';
  /** Get BuildPublicData by ID */
  byId?: Maybe<BuildPublicData>;
};


export type BuildPublicDataQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type BuildQuery = {
  __typename?: 'BuildQuery';
  /**
   * Get all builds for a specific app.
   * They are sorted from latest to oldest.
   * @deprecated Use App.builds instead
   */
  allForApp: Array<Maybe<Build>>;
  /** Look up EAS Build by build ID */
  byId: Build;
};


export type BuildQuery_AllForAppArgs = {
  appId: Scalars['String']['input'];
  limit?: InputMaybe<Scalars['Int']['input']>;
  offset?: InputMaybe<Scalars['Int']['input']>;
  platform?: InputMaybe<AppPlatform>;
  status?: InputMaybe<BuildStatus>;
};


export type BuildQuery_ByIdArgs = {
  buildId: Scalars['ID']['input'];
};

export type BuildResignInput = {
  applicationArchiveSource?: InputMaybe<ProjectArchiveSourceInput>;
};

export enum BuildResourceClass {
  AndroidDefault = 'ANDROID_DEFAULT',
  AndroidLarge = 'ANDROID_LARGE',
  AndroidMedium = 'ANDROID_MEDIUM',
  IosDefault = 'IOS_DEFAULT',
  /** @deprecated No longer available. Use IOS_M_LARGE instead. */
  IosIntelLarge = 'IOS_INTEL_LARGE',
  /** @deprecated No longer available. Use IOS_M_MEDIUM instead. */
  IosIntelMedium = 'IOS_INTEL_MEDIUM',
  IosLarge = 'IOS_LARGE',
  /** @deprecated Use IOS_M_MEDIUM instead */
  IosM1Large = 'IOS_M1_LARGE',
  /** @deprecated Use IOS_M_MEDIUM instead */
  IosM1Medium = 'IOS_M1_MEDIUM',
  IosMedium = 'IOS_MEDIUM',
  IosMLarge = 'IOS_M_LARGE',
  IosMMedium = 'IOS_M_MEDIUM',
  Legacy = 'LEGACY',
  LinuxLarge = 'LINUX_LARGE',
  LinuxMedium = 'LINUX_MEDIUM'
}

export enum BuildRetryDisabledReason {
  AlreadyRetried = 'ALREADY_RETRIED',
  InvalidStatus = 'INVALID_STATUS',
  IsGithubBuild = 'IS_GITHUB_BUILD',
  IsWorkflowBuild = 'IS_WORKFLOW_BUILD',
  LocalBuildsNotRetryable = 'LOCAL_BUILDS_NOT_RETRYABLE',
  NotCompletedYet = 'NOT_COMPLETED_YET',
  TooMuchTimeElapsed = 'TOO_MUCH_TIME_ELAPSED'
}

export enum BuildStatus {
  Canceled = 'CANCELED',
  Errored = 'ERRORED',
  Finished = 'FINISHED',
  InProgress = 'IN_PROGRESS',
  InQueue = 'IN_QUEUE',
  New = 'NEW',
  PendingCancel = 'PENDING_CANCEL'
}

export type BuildSubmissionEdge = {
  __typename?: 'BuildSubmissionEdge';
  cursor: Scalars['String']['output'];
  node: Submission;
};

export type BuildSubmissionsConnection = {
  __typename?: 'BuildSubmissionsConnection';
  edges: Array<BuildSubmissionEdge>;
  pageInfo: PageInfo;
};

export enum BuildTrigger {
  EasCli = 'EAS_CLI',
  GitBasedIntegration = 'GIT_BASED_INTEGRATION'
}

export type BuildUpdatesInput = {
  channel?: InputMaybe<Scalars['String']['input']>;
};

export enum BuildWorkflow {
  Generic = 'GENERIC',
  Managed = 'MANAGED',
  Unknown = 'UNKNOWN'
}

export type ChannelBuildOrEmbeddedUpdate = Build | EmbeddedUpdate;

export type ChannelBuildOrEmbeddedUpdateEdge = {
  __typename?: 'ChannelBuildOrEmbeddedUpdateEdge';
  cursor: Scalars['String']['output'];
  node: ChannelBuildOrEmbeddedUpdate;
};

export type ChannelBuildsAndEmbeddedUpdatesConnection = {
  __typename?: 'ChannelBuildsAndEmbeddedUpdatesConnection';
  edges: Array<ChannelBuildOrEmbeddedUpdateEdge>;
  pageInfo: PageInfo;
};

export type ChannelFilterInput = {
  searchTerm?: InputMaybe<Scalars['String']['input']>;
};

export type ChannelQuery = {
  __typename?: 'ChannelQuery';
  /** Query a Channel by ID */
  byId: UpdateChannel;
};


export type ChannelQuery_ByIdArgs = {
  channelId: Scalars['ID']['input'];
};

export type ChannelRuntimeCumulativeMetricsOverTimeData = {
  __typename?: 'ChannelRuntimeCumulativeMetricsOverTimeData';
  data: LineChartData;
  metricsAtLastTimestamp: Array<LineDatapoint>;
  mostPopularUpdates: Array<Update>;
};

export type ChannelRuntimeEdge = {
  __typename?: 'ChannelRuntimeEdge';
  cursor: Scalars['String']['output'];
  node: RuntimeWithLastActivity;
};

export type ChannelRuntimesConnection = {
  __typename?: 'ChannelRuntimesConnection';
  edges: Array<ChannelRuntimeEdge>;
  pageInfo: PageInfo;
};

export type Charge = {
  __typename?: 'Charge';
  amount: Scalars['Int']['output'];
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  invoiceId?: Maybe<Scalars['String']['output']>;
  paid: Scalars['Boolean']['output'];
  receiptUrl?: Maybe<Scalars['String']['output']>;
  wasRefunded: Scalars['Boolean']['output'];
};

export type ClaudeAuthorization = {
  __typename?: 'ClaudeAuthorization';
  authorizationUrl: Scalars['String']['output'];
  expiresAt: Scalars['DateTime']['output'];
  requestId: Scalars['ID']['output'];
};

export type CodeSigningInfo = {
  __typename?: 'CodeSigningInfo';
  alg: Scalars['String']['output'];
  keyid: Scalars['String']['output'];
  sig: Scalars['String']['output'];
};

export type CodeSigningInfoInput = {
  alg: Scalars['String']['input'];
  keyid: Scalars['String']['input'];
  sig: Scalars['String']['input'];
};

export type CodexConnectionPollResult = {
  __typename?: 'CodexConnectionPollResult';
  connection?: Maybe<AgentProviderConnection>;
  status: AgentProviderConnectionAuthorizationStatus;
};

export type CodexDeviceAuthorization = {
  __typename?: 'CodexDeviceAuthorization';
  expiresAt: Scalars['DateTime']['output'];
  pollingIntervalSeconds: Scalars['Int']['output'];
  requestId: Scalars['ID']['output'];
  userCode: Scalars['String']['output'];
  verificationUrl: Scalars['String']['output'];
};

export type CompleteClaudeConnectionInput = {
  authorizationCode: Scalars['String']['input'];
  requestId: Scalars['ID']['input'];
};

export type CompletePostHogConnectionInput = {
  code: Scalars['String']['input'];
  state: Scalars['ID']['input'];
};

export type CompleteSupabaseOAuthInput = {
  code: Scalars['String']['input'];
  state: Scalars['ID']['input'];
};

export type Concurrencies = {
  __typename?: 'Concurrencies';
  android: Scalars['Int']['output'];
  ios: Scalars['Int']['output'];
  total: Scalars['Int']['output'];
};

export type ConcurrencyConsumer = Build | JobRun;

export enum ContinentCode {
  Af = 'AF',
  An = 'AN',
  As = 'AS',
  Eu = 'EU',
  Na = 'NA',
  Oc = 'OC',
  Sa = 'SA',
  T1 = 'T1'
}

export type ConvexIntegrationQuery = {
  __typename?: 'ConvexIntegrationQuery';
  clientIdentifier: Scalars['String']['output'];
};

export type ConvexProject = {
  __typename?: 'ConvexProject';
  app: App;
  convexProjectIdentifier: Scalars['String']['output'];
  convexProjectName: Scalars['String']['output'];
  convexProjectSlug: Scalars['String']['output'];
  convexTeamConnection: ConvexTeamConnection;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type ConvexProjectMutation = {
  __typename?: 'ConvexProjectMutation';
  deleteConvexProject: Scalars['ID']['output'];
  setupConvexProject: SetupConvexProjectResult;
};


export type ConvexProjectMutation_DeleteConvexProjectArgs = {
  convexProjectId: Scalars['ID']['input'];
};


export type ConvexProjectMutation_SetupConvexProjectArgs = {
  input: SetupConvexProjectInput;
};

export type ConvexTeamConnection = {
  __typename?: 'ConvexTeamConnection';
  account: Account;
  convexProjects: Array<ConvexProject>;
  convexTeamIdentifier: Scalars['String']['output'];
  convexTeamName: Scalars['String']['output'];
  convexTeamSlug: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  hasBeenClaimed: Scalars['Boolean']['output'];
  id: Scalars['ID']['output'];
  invitedAt?: Maybe<Scalars['DateTime']['output']>;
  invitedEmail?: Maybe<Scalars['String']['output']>;
  updatedAt: Scalars['DateTime']['output'];
};

export type ConvexTeamConnectionMutation = {
  __typename?: 'ConvexTeamConnectionMutation';
  createConvexTeamConnection: ConvexTeamConnection;
  deleteConvexTeamConnection: ConvexTeamConnection;
  sendConvexTeamInviteToVerifiedEmail: Scalars['Boolean']['output'];
};


export type ConvexTeamConnectionMutation_CreateConvexTeamConnectionArgs = {
  convexTeamConnectionData: CreateConvexTeamConnectionInput;
};


export type ConvexTeamConnectionMutation_DeleteConvexTeamConnectionArgs = {
  convexTeamConnectionId: Scalars['ID']['input'];
};


export type ConvexTeamConnectionMutation_SendConvexTeamInviteToVerifiedEmailArgs = {
  input: SendConvexTeamInviteToVerifiedEmailInput;
};

export enum CrashSampleFor {
  Newest = 'NEWEST',
  Oldest = 'OLDEST'
}

export type CrashesFilters = {
  crashKind?: InputMaybe<Array<WorkerDeploymentCrashKind>>;
  name?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type CreateAccessTokenInput = {
  actorID: Scalars['ID']['input'];
  /**
   * When given, the token stops authenticating this many seconds after it is created, from 1 to
   * 31536000 (365 days). Omit it for a token that never expires.
   */
  expiresInSeconds?: InputMaybe<Scalars['Int']['input']>;
  note?: InputMaybe<Scalars['String']['input']>;
  /**
   * When given, requests authenticated with the new token are restricted to these scopes instead
   * of the actor's full access. Either a single ALL_ACCOUNTS scope or one ACCOUNT scope per
   * account.
   */
  scopes?: InputMaybe<Array<AccessTokenScopeInput>>;
};

export type CreateAccessTokenResponse = {
  __typename?: 'CreateAccessTokenResponse';
  /** AccessToken created */
  accessToken: AccessToken;
  /** Full token string to be used for authentication */
  token: Scalars['String']['output'];
};

export type CreateAndroidDeviceRunSessionInput = {
  /** AVD hardware profile id to use for the emulator (e.g. "pixel_9"). Defaults to "medium_phone". */
  deviceIdentifier?: InputMaybe<Scalars['String']['input']>;
  /** Experimental. npm version or dist-tag of expo-emulator-capture that the Android emulator preloads (e.g. "0.1.0" or "canary"). */
  experimentalEmulatorCaptureVersion?: InputMaybe<Scalars['String']['input']>;
  /**
   * Logs to record during the session and upload afterward: emulator-output and device-logcat. Defaults to
   * ["emulator-output"]. An empty list disables recording and uploading both sources. Device-wide logcat can contain
   * credentials and personal data; include device-logcat only when you want to retain it.
   * Logs are not redacted and follow the artifact retention policy.
   */
  logSources?: InputMaybe<Array<Scalars['String']['input']>>;
  /**
   * Android SDK system image package to use for the emulator (e.g.
   * "system-images;android-35;google_apis;x86_64").
   */
  systemImagePackage?: InputMaybe<Scalars['String']['input']>;
};

export type CreateAndroidSubmissionInput = {
  appId: Scalars['ID']['input'];
  archiveSource?: InputMaybe<SubmissionArchiveSourceInput>;
  config: AndroidSubmissionConfigInput;
  submittedBuildId?: InputMaybe<Scalars['ID']['input']>;
};

export type CreateAppStoreReviewSourceInput = {
  appId: Scalars['ID']['input'];
  appStoreConnectApiKeyId: Scalars['ID']['input'];
  /** Apple's numeric ID for the app, from remoteAppStoreConnectApps. */
  ascAppIdentifier: Scalars['String']['input'];
};

export type CreateBrownfieldArtifactInput = {
  appId: Scalars['ID']['input'];
  bundleName: Scalars['String']['input'];
  /** Filename for the artifact (e.g. "MyFramework.xcframework.tar.gz"). */
  filename: Scalars['String']['input'];
  platform: AppPlatform;
  /** The ID of the turtle job run that is producing this artifact. */
  producingTurtleJobRunId: Scalars['ID']['input'];
  /** Size of the artifact in bytes. Required for generating the signed upload URL. */
  size: Scalars['Int']['input'];
  /** Optional. If omitted, the version is auto-incremented from the latest artifact for the same platform and bundle name. */
  version?: InputMaybe<Scalars['String']['input']>;
};

export type CreateBrownfieldArtifactResult = {
  __typename?: 'CreateBrownfieldArtifactResult';
  artifact: BrownfieldArtifact;
  /** Headers to include with the upload request. */
  uploadHeaders: Scalars['JSONObject']['output'];
  /** Signed URL to upload the artifact to. */
  uploadUrl: Scalars['String']['output'];
};

export type CreateBuildResult = {
  __typename?: 'CreateBuildResult';
  build: Build;
  deprecationInfo?: Maybe<EasBuildDeprecationInfo>;
};

export type CreateConvexTeamConnectionInput = {
  accountId: Scalars['ID']['input'];
  convexTeamName?: InputMaybe<Scalars['String']['input']>;
  deploymentRegion: Scalars['String']['input'];
};

export type CreateDeviceRunSessionInput = {
  /**
   * The coding agent sending this request, recorded for analytics only and never used for
   * authorization. Surrounding whitespace is trimmed, and a blank value or one over 200 characters
   * is treated as omitted.
   */
  agentId?: InputMaybe<Scalars['String']['input']>;
  /**
   * The coding agent's own session identifier, recorded for analytics only and never used for
   * authorization. Surrounding whitespace is trimmed, and a blank value or one over 200 characters
   * is treated as omitted.
   */
  agentSessionId?: InputMaybe<Scalars['String']['input']>;
  /** Android emulator options. Only supported when platform is ANDROID. */
  android?: InputMaybe<CreateAndroidDeviceRunSessionInput>;
  appId: Scalars['ID']['input'];
  /**
   * Application archive URL to download, install, and launch before the simulator session
   * becomes available. Mutually exclusive with buildId, buildFingerprint, and expoGo.
   */
  applicationArchiveUrl?: InputMaybe<Scalars['String']['input']>;
  /**
   * Fingerprint hash of an EAS Build to install and launch before the simulator session becomes
   * available; the server resolves it to the most recent installable build with this fingerprint.
   * Mutually exclusive with buildId, applicationArchiveUrl, and expoGo.
   */
  buildFingerprint?: InputMaybe<Scalars['String']['input']>;
  /**
   * EAS Build to install and launch before the simulator session becomes available.
   * Mutually exclusive with buildFingerprint, applicationArchiveUrl, and expoGo.
   */
  buildId?: InputMaybe<Scalars['ID']['input']>;
  /**
   * Origins of pages that may call the session's preview host API cross-origin, for example to
   * render the device with @expo/hub-client. Framing the preview does not need this. Same value
   * rules as frameAncestors. At most 10. The page still needs the preview token from remoteConfig.
   * If omitted, only expo.dev may call the preview API cross-origin. Available on Production and
   * Enterprise plans.
   */
  corsOrigins?: InputMaybe<Array<Scalars['String']['input']>>;
  /**
   * Where the virtual device's proxied network traffic exits to the internet. If
   * omitted, all traffic exits from EAS infrastructure.
   */
  egress?: InputMaybe<DeviceRunSessionEgress>;
  /**
   * Install and launch Expo Go before the simulator session becomes available. The server resolves
   * the platform-specific application archive. Mutually exclusive with buildId, buildFingerprint,
   * and applicationArchiveUrl.
   */
  expoGo?: InputMaybe<Scalars['Boolean']['input']>;
  /**
   * Origins of pages that may embed the session's preview host in a frame, next to expo.dev.
   * Each value is an https origin such as https://app.example.com or a subdomain wildcard such
   * as https://*.example.com; plain http is accepted for localhost only. At most 10. The
   * embedding page still needs the preview token from remoteConfig, and whoever embeds the
   * preview can also control the device. If omitted, only expo.dev may embed the preview.
   * Available on Production and Enterprise plans.
   */
  frameAncestors?: InputMaybe<Array<Scalars['String']['input']>>;
  /** iOS Simulator options. Only supported when platform is IOS. */
  ios?: InputMaybe<CreateIosDeviceRunSessionInput>;
  /**
   * Arguments passed to the installed application when it is launched. Requires buildId,
   * applicationArchiveUrl, or expoGo.
   */
  launchArgs?: InputMaybe<Array<Scalars['String']['input']>>;
  /**
   * Stop the session automatically after this many minutes without observed
   * session activity. Must be positive and no greater than the session's maximum
   * duration (maxRunTimeMinutes when set). If omitted, the session has no idle
   * timeout.
   */
  maxIdleTimeMinutes?: InputMaybe<Scalars['Int']['input']>;
  /**
   * Maximum usable session duration, in minutes, starting when the remote session
   * is ready. Must be non-negative and no greater than 40 for normal-priority
   * accounts or 115 for high-priority accounts. The backing job receives an
   * additional five minutes for cleanup.
   */
  maxRunTimeMinutes?: InputMaybe<Scalars['Int']['input']>;
  /**
   * Human-readable label for the session, at most 255 characters after leading and
   * trailing whitespace is trimmed. If omitted, the session is unnamed and clients
   * fall back to identifying it by id.
   */
  name?: InputMaybe<Scalars['String']['input']>;
  /**
   * Capture HTTP(S) traffic from apps on the device for live inspection. iOS only.
   * HTTPS is decrypted, so captured traffic can contain credentials and cookies in cleartext.
   * If omitted, network capture is disabled.
   */
  networkCapture?: InputMaybe<Scalars['Boolean']['input']>;
  /**
   * What network capture may keep beyond method, URL, status, timing and size: header, query,
   * request-body, response-body. Each can carry credentials, so nothing here is recorded unless
   * it is asked for. Requires networkCapture.
   */
  networkCaptureFields?: InputMaybe<Array<Scalars['String']['input']>>;
  /**
   * Record network capture as a HAR artifact for access after the session. Requires networkCapture.
   * If omitted, HAR artifact recording is disabled.
   */
  networkCaptureRecording?: InputMaybe<Scalars['Boolean']['input']>;
  /**
   * Expo or development-client URL to open after launching the installed application. Requires
   * buildId, applicationArchiveUrl, or expoGo.
   */
  openUrl?: InputMaybe<Scalars['String']['input']>;
  /**
   * The version of the package backing the device run session (e.g. "0.1.3-alpha.3").
   * If omitted, consumers treat the session as pinned to "latest".
   */
  packageVersion?: InputMaybe<Scalars['String']['input']>;
  platform: AppPlatform;
  /**
   * Prefer public preview links and show the preview host's Share button. Defaults to false.
   * This is a presentation preference and does not change access to bearer links.
   */
  publicPreview?: InputMaybe<Scalars['Boolean']['input']>;
  /**
   * The client sending this request, recorded for analytics only. Omit it when the
   * client is not one of the listed values; the session is then reported as unknown.
   */
  requestOrigin?: InputMaybe<DeviceRunSessionRequestOrigin>;
  resourceClass?: InputMaybe<DeviceRunSessionResourceClass>;
  /**
   * Expo SDK version used to select an Expo Go application archive. Only supported when expoGo is
   * true. If omitted, the current Expo Go archive for the platform is used.
   */
  sdkVersion?: InputMaybe<Scalars['String']['input']>;
  /** Free-form labels for grouping sessions, for example one per app variant. */
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
  type: DeviceRunSessionType;
};

export type CreateEnvironmentSecretInput = {
  name: Scalars['String']['input'];
  type?: InputMaybe<EnvironmentSecretType>;
  value: Scalars['String']['input'];
};

export type CreateEnvironmentVariableInput = {
  environments?: InputMaybe<Array<Scalars['EnvironmentVariableEnvironment']['input']>>;
  fileName?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
  overwrite?: InputMaybe<Scalars['Boolean']['input']>;
  type?: InputMaybe<EnvironmentSecretType>;
  value: Scalars['String']['input'];
  visibility: EnvironmentVariableVisibility;
};

export type CreateFingerprintInput = {
  hash: Scalars['String']['input'];
  source?: InputMaybe<FingerprintSourceInput>;
};

export type CreateGitHubAppInstallationInput = {
  accountId: Scalars['ID']['input'];
  githubAppRegistrationId?: InputMaybe<Scalars['ID']['input']>;
  installationIdentifier: Scalars['Int']['input'];
};

export type CreateGitHubBuildTriggerInput = {
  appId: Scalars['ID']['input'];
  autoSubmit: Scalars['Boolean']['input'];
  buildProfile: Scalars['String']['input'];
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  executionBehavior: GitHubBuildTriggerExecutionBehavior;
  isActive: Scalars['Boolean']['input'];
  platform: AppPlatform;
  /** A branch or tag name, or a wildcard pattern where the code change originates from. For example, `main` or `release/*`. */
  sourcePattern: Scalars['String']['input'];
  submitProfile?: InputMaybe<Scalars['String']['input']>;
  /** A branch name or a wildcard pattern that the pull request targets. For example, `main` or `release/*`. */
  targetPattern?: InputMaybe<Scalars['String']['input']>;
  type: GitHubBuildTriggerType;
};

export type CreateGitHubJobRunTriggerInput = {
  appId: Scalars['ID']['input'];
  isActive: Scalars['Boolean']['input'];
  jobType: GitHubJobRunJobType;
  sourcePattern: Scalars['String']['input'];
  targetPattern?: InputMaybe<Scalars['String']['input']>;
  triggerType: GitHubJobRunTriggerType;
};

export type CreateGitHubRepositoryInput = {
  appId: Scalars['ID']['input'];
  githubAppInstallationId: Scalars['ID']['input'];
  githubRepositoryIdentifier: Scalars['Int']['input'];
  nodeIdentifier: Scalars['String']['input'];
};

export type CreateGitHubRepositorySettingsInput = {
  appId: Scalars['ID']['input'];
  /** The base directory is the directory to change to before starting a build. This string should be a properly formatted POSIX path starting with '/', './', or the name of the directory relative to the root of the repository. Valid examples include: '/apps/expo-app', './apps/expo-app', and 'apps/expo-app'. This is intended for monorepos or apps that live in a subdirectory of a repository. */
  baseDirectory: Scalars['String']['input'];
};

export type CreateIosDeviceRunSessionInput = {
  /**
   * Simulator device name to use for the session (e.g. "iPhone 17 Pro"). Defaults to
   * "iPhone 17".
   */
  deviceIdentifier?: InputMaybe<Scalars['String']['input']>;
};

export type CreateIosSubmissionInput = {
  appId: Scalars['ID']['input'];
  archiveSource?: InputMaybe<SubmissionArchiveSourceInput>;
  config: IosSubmissionConfigInput;
  submittedBuildId?: InputMaybe<Scalars['ID']['input']>;
};

export type CreatePostHogAccountRequestInput = {
  accountId: Scalars['ID']['input'];
  region: PostHogRegion;
};

export type CreatePostHogDeepLinkInput = {
  /** When set, deep-links to this app's linked PostHog project; otherwise lands on the organization home. */
  appId?: InputMaybe<Scalars['ID']['input']>;
  posthogOrganizationConnectionId: Scalars['ID']['input'];
  /** Which EAS surface opened the link; omitted lets PostHog apply its own default. */
  purpose?: InputMaybe<PostHogDeepLinkPurpose>;
};

export type CreateSandboxInput = {
  agentRunId?: InputMaybe<Scalars['ID']['input']>;
  appId: Scalars['ID']['input'];
  image?: InputMaybe<Scalars['String']['input']>;
  maxDurationSeconds?: InputMaybe<Scalars['Int']['input']>;
  operatingSystem: SandboxOperatingSystem;
  projectArchive?: InputMaybe<SandboxProjectArchiveInput>;
  resourceClass: SandboxResourceClass;
};

export type CreateSentryProjectInput = {
  appId: Scalars['ID']['input'];
  sentryProjectId: Scalars['String']['input'];
  sentryProjectSlug: Scalars['String']['input'];
};

export type CreateSharedEnvironmentVariableInput = {
  environments?: InputMaybe<Array<Scalars['EnvironmentVariableEnvironment']['input']>>;
  fileName?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
  overwrite?: InputMaybe<Scalars['Boolean']['input']>;
  type?: InputMaybe<EnvironmentSecretType>;
  value: Scalars['String']['input'];
  visibility: EnvironmentVariableVisibility;
};

export type CreateSubmissionResult = {
  __typename?: 'CreateSubmissionResult';
  /** Created submission */
  submission: Submission;
};

export type CreateVexoAccountConnectionInput = {
  accountId: Scalars['ID']['input'];
  code: Scalars['String']['input'];
};

export type CreateVexoAppInput = {
  appId: Scalars['ID']['input'];
  domain?: InputMaybe<Scalars['String']['input']>;
  iconUrl?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
  owner: Scalars['String']['input'];
  slug: Scalars['String']['input'];
  vexoIdentifier: Scalars['String']['input'];
};

export type CreateWorkflowDeviceTestCaseResultsInput = {
  /** Test case results to create. (path, retryCount) pairs must be unique. */
  testCaseResults: Array<WorkflowDeviceTestCaseResultInput>;
  /** ID of the workflow job to associate results with. */
  workflowJobId: Scalars['ID']['input'];
};

/** How long the credential that authenticated a request lives */
export enum CredentialLifetime {
  /**
   * A session or an access token, scoped or not, including an access token with an expiry. The
   * actor holds it and can revoke it.
   */
  LongLived = 'LONG_LIVED',
  /**
   * A token that is handed to a build or workflow job, such as its EXPO_TOKEN. It expires on its
   * own.
   */
  ShortLived = 'SHORT_LIVED'
}

export type CumulativeAverageMetrics = {
  __typename?: 'CumulativeAverageMetrics';
  averageUpdatePayloadBytes: Scalars['Int']['output'];
  launchAssetCount: Scalars['Int']['output'];
};

export type CumulativeMetrics = {
  __typename?: 'CumulativeMetrics';
  data: UpdatesMetricsData;
  metricsAtLastTimestamp: CumulativeMetricsTotals;
};

export type CumulativeMetricsOverTimeData = {
  __typename?: 'CumulativeMetricsOverTimeData';
  data: LineChartData;
  metricsAtLastTimestamp: Array<LineDatapoint>;
};

export type CumulativeMetricsTotals = {
  __typename?: 'CumulativeMetricsTotals';
  totalFailedInstalls: Scalars['Int']['output'];
  totalInstalls: Scalars['Int']['output'];
};

export type CumulativeUpdatesDataset = {
  __typename?: 'CumulativeUpdatesDataset';
  cumulative: Array<Scalars['Int']['output']>;
  difference: Array<Scalars['Int']['output']>;
  id: Scalars['String']['output'];
  label: Scalars['String']['output'];
};

export type CustomBuildConfigInput = {
  path: Scalars['String']['input'];
};

export type CustomDomainDnsRecord = {
  __typename?: 'CustomDomainDNSRecord';
  dnsContent: Scalars['String']['output'];
  dnsName: Scalars['String']['output'];
  dnsType: CustomDomainDnsRecordType;
  isConfigured: Scalars['Boolean']['output'];
};

export enum CustomDomainDnsRecordType {
  A = 'A',
  Cname = 'CNAME',
  Txt = 'TXT'
}

export type CustomDomainMutation = {
  __typename?: 'CustomDomainMutation';
  deleteCustomDomain: DeleteCustomDomainResult;
  refreshCustomDomain: WorkerCustomDomain;
  registerCustomDomain: WorkerCustomDomain;
};


export type CustomDomainMutation_DeleteCustomDomainArgs = {
  customDomainId: Scalars['ID']['input'];
};


export type CustomDomainMutation_RefreshCustomDomainArgs = {
  customDomainId: Scalars['ID']['input'];
};


export type CustomDomainMutation_RegisterCustomDomainArgs = {
  aliasName?: InputMaybe<Scalars['WorkerDeploymentIdentifier']['input']>;
  appId: Scalars['ID']['input'];
  hostname: Scalars['String']['input'];
};

export type CustomDomainSetup = {
  __typename?: 'CustomDomainSetup';
  sslErrors?: Maybe<Array<Scalars['String']['output']>>;
  sslStatus?: Maybe<CustomDomainStatus>;
  status: CustomDomainStatus;
  verificationErrors?: Maybe<Array<Scalars['String']['output']>>;
  verificationStatus?: Maybe<CustomDomainStatus>;
};

export enum CustomDomainStatus {
  Active = 'ACTIVE',
  Error = 'ERROR',
  Pending = 'PENDING',
  TimedOut = 'TIMED_OUT'
}

export enum DashboardViewPin {
  Activity = 'ACTIVITY',
  Overview = 'OVERVIEW'
}

export type DatasetTimespan = {
  end: Scalars['DateTime']['input'];
  start: Scalars['DateTime']['input'];
};

export type DeleteAccessTokenResult = {
  __typename?: 'DeleteAccessTokenResult';
  id: Scalars['ID']['output'];
};

export type DeleteAccountResult = {
  __typename?: 'DeleteAccountResult';
  id: Scalars['ID']['output'];
};

export type DeleteAccountSsoConfigurationResult = {
  __typename?: 'DeleteAccountSSOConfigurationResult';
  id: Scalars['ID']['output'];
};

export type DeleteAliasResult = {
  __typename?: 'DeleteAliasResult';
  aliasName?: Maybe<Scalars['WorkerDeploymentIdentifier']['output']>;
  id: Scalars['ID']['output'];
};

export type DeleteAndroidAppCredentialsResult = {
  __typename?: 'DeleteAndroidAppCredentialsResult';
  id: Scalars['ID']['output'];
};

export type DeleteAndroidKeystoreResult = {
  __typename?: 'DeleteAndroidKeystoreResult';
  id: Scalars['ID']['output'];
};

export type DeleteAppStoreConnectAppResult = {
  __typename?: 'DeleteAppStoreConnectAppResult';
  id: Scalars['ID']['output'];
};

export type DeleteAppleDeviceResult = {
  __typename?: 'DeleteAppleDeviceResult';
  id: Scalars['ID']['output'];
};

export type DeleteAppleDistributionCertificateResult = {
  __typename?: 'DeleteAppleDistributionCertificateResult';
  id: Scalars['ID']['output'];
};

export type DeleteAppleProvisioningProfileResult = {
  __typename?: 'DeleteAppleProvisioningProfileResult';
  id: Scalars['ID']['output'];
};

export type DeleteBuildAnnotationResult = {
  __typename?: 'DeleteBuildAnnotationResult';
  buildAnnotationId: Scalars['ID']['output'];
};

export type DeleteCustomDomainResult = {
  __typename?: 'DeleteCustomDomainResult';
  appId: Scalars['ID']['output'];
  hostname: Scalars['String']['output'];
  id: Scalars['ID']['output'];
};

export type DeleteDeviceRunSessionResult = {
  __typename?: 'DeleteDeviceRunSessionResult';
  id: Scalars['ID']['output'];
};

export type DeleteDiscordUserResult = {
  __typename?: 'DeleteDiscordUserResult';
  id: Scalars['ID']['output'];
};

export type DeleteEmbeddedUpdateResult = {
  __typename?: 'DeleteEmbeddedUpdateResult';
  id: Scalars['ID']['output'];
};

export type DeleteEnvironmentSecretResult = {
  __typename?: 'DeleteEnvironmentSecretResult';
  id: Scalars['ID']['output'];
};

export type DeleteEnvironmentVariableResult = {
  __typename?: 'DeleteEnvironmentVariableResult';
  id: Scalars['ID']['output'];
};

export type DeleteGitHubUserResult = {
  __typename?: 'DeleteGitHubUserResult';
  id: Scalars['ID']['output'];
};

export type DeleteGoogleServiceAccountKeyResult = {
  __typename?: 'DeleteGoogleServiceAccountKeyResult';
  id: Scalars['ID']['output'];
};

export type DeleteIosAppBuildCredentialsResult = {
  __typename?: 'DeleteIosAppBuildCredentialsResult';
  id: Scalars['ID']['output'];
};

export type DeleteIosAppCredentialsResult = {
  __typename?: 'DeleteIosAppCredentialsResult';
  id: Scalars['ID']['output'];
};

export type DeleteLogRocketOrganizationResult = {
  __typename?: 'DeleteLogRocketOrganizationResult';
  accountId: Scalars['ID']['output'];
};

export type DeleteLogRocketProjectResult = {
  __typename?: 'DeleteLogRocketProjectResult';
  id: Scalars['ID']['output'];
};

export type DeleteObserveDebugSymbolsUploadResult = {
  __typename?: 'DeleteObserveDebugSymbolsUploadResult';
  uploadId: Scalars['ID']['output'];
};

export type DeleteRobotResult = {
  __typename?: 'DeleteRobotResult';
  id: Scalars['ID']['output'];
};

export type DeleteSsoUserResult = {
  __typename?: 'DeleteSSOUserResult';
  id: Scalars['ID']['output'];
};

export type DeleteSentryInstallationResult = {
  __typename?: 'DeleteSentryInstallationResult';
  id: Scalars['ID']['output'];
};

export type DeleteSentryProjectResult = {
  __typename?: 'DeleteSentryProjectResult';
  id: Scalars['ID']['output'];
};

export type DeleteStoreReviewReplyResult = {
  __typename?: 'DeleteStoreReviewReplyResult';
  /** The ID of the review that the reply was removed from. */
  storeReviewId: Scalars['ID']['output'];
};

export type DeleteStoreReviewSourceResult = {
  __typename?: 'DeleteStoreReviewSourceResult';
  id: Scalars['ID']['output'];
};

export type DeleteUpdateBranchResult = {
  __typename?: 'DeleteUpdateBranchResult';
  id: Scalars['ID']['output'];
};

export type DeleteUpdateChannelResult = {
  __typename?: 'DeleteUpdateChannelResult';
  id: Scalars['ID']['output'];
};

export type DeleteWebhookResult = {
  __typename?: 'DeleteWebhookResult';
  id: Scalars['ID']['output'];
};

export type DeleteWorkerDeploymentResult = {
  __typename?: 'DeleteWorkerDeploymentResult';
  deploymentIdentifier: Scalars['WorkerDeploymentIdentifier']['output'];
  id: Scalars['ID']['output'];
};

/** Represents a Deployment - a set of Builds with the same Runtime Version and Channel */
export type Deployment = {
  __typename?: 'Deployment';
  buildCount: Scalars['Int']['output'];
  builds: DeploymentBuildsConnection;
  channel: UpdateChannel;
  id: Scalars['ID']['output'];
  /** Ordered the same way as 'updateBranches' in UpdateChannel */
  latestUpdatesPerBranch: Array<LatestUpdateOnBranch>;
  runtime: Runtime;
};


/** Represents a Deployment - a set of Builds with the same Runtime Version and Channel */
export type Deployment_BuildCountArgs = {
  statuses?: InputMaybe<Array<BuildStatus>>;
};


/** Represents a Deployment - a set of Builds with the same Runtime Version and Channel */
export type Deployment_BuildsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<DeploymentBuildFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


/** Represents a Deployment - a set of Builds with the same Runtime Version and Channel */
export type Deployment_LatestUpdatesPerBranchArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};

export type DeploymentBuildEdge = {
  __typename?: 'DeploymentBuildEdge';
  cursor: Scalars['String']['output'];
  node: Build;
};

export type DeploymentBuildFilterInput = {
  status?: InputMaybe<BuildStatus>;
};

/** Represents the connection over the builds edge of a Deployment */
export type DeploymentBuildsConnection = {
  __typename?: 'DeploymentBuildsConnection';
  edges: Array<DeploymentBuildEdge>;
  pageInfo: PageInfo;
};

export type DeploymentCumulativeMetricsOverTimeData = {
  __typename?: 'DeploymentCumulativeMetricsOverTimeData';
  data: LineChartData;
  metricsAtLastTimestamp: Array<LineDatapoint>;
  mostPopularUpdates: Array<Update>;
};

export type DeploymentEdge = {
  __typename?: 'DeploymentEdge';
  cursor: Scalars['String']['output'];
  node: Deployment;
};

export type DeploymentFilterInput = {
  channel?: InputMaybe<Scalars['String']['input']>;
  runtimeVersion?: InputMaybe<Scalars['String']['input']>;
};

export type DeploymentQuery = {
  __typename?: 'DeploymentQuery';
  /** Query a Deployment by ID */
  byId: Deployment;
};


export type DeploymentQuery_ByIdArgs = {
  deploymentId: Scalars['ID']['input'];
};

export type DeploymentResult = {
  __typename?: 'DeploymentResult';
  data?: Maybe<UpdateDeploymentsConnection>;
  error?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type DeploymentSignedUrlResult = {
  __typename?: 'DeploymentSignedUrlResult';
  deploymentIdentifier: Scalars['ID']['output'];
  pendingWorkerDeploymentId: Scalars['ID']['output'];
  url: Scalars['String']['output'];
};

/** Represents the connection over the deployments edge of an App */
export type DeploymentsConnection = {
  __typename?: 'DeploymentsConnection';
  edges: Array<DeploymentEdge>;
  pageInfo: PageInfo;
};

export type DeploymentsMutation = {
  __typename?: 'DeploymentsMutation';
  assignAlias: WorkerDeploymentAlias;
  /** Create a signed deployment URL */
  createSignedDeploymentUrl: DeploymentSignedUrlResult;
  deleteAlias: DeleteAliasResult;
  deleteWorkerDeployment: DeleteWorkerDeploymentResult;
  deleteWorkerDeploymentByIdentifier: DeleteWorkerDeploymentResult;
};


export type DeploymentsMutation_AssignAliasArgs = {
  aliasName?: InputMaybe<Scalars['WorkerDeploymentIdentifier']['input']>;
  appId: Scalars['ID']['input'];
  deploymentIdentifier: Scalars['ID']['input'];
};


export type DeploymentsMutation_CreateSignedDeploymentUrlArgs = {
  appId: Scalars['ID']['input'];
  deploymentIdentifier?: InputMaybe<Scalars['ID']['input']>;
};


export type DeploymentsMutation_DeleteAliasArgs = {
  aliasName?: InputMaybe<Scalars['WorkerDeploymentIdentifier']['input']>;
  appId: Scalars['ID']['input'];
};


export type DeploymentsMutation_DeleteWorkerDeploymentArgs = {
  workerDeploymentId: Scalars['ID']['input'];
};


export type DeploymentsMutation_DeleteWorkerDeploymentByIdentifierArgs = {
  appId: Scalars['ID']['input'];
  deploymentIdentifier: Scalars['ID']['input'];
};

export type DeviceRunSession = ActivityTimelineProjectActivity & {
  __typename?: 'DeviceRunSession';
  activityTimestamp: Scalars['DateTime']['output'];
  actor?: Maybe<Actor>;
  app: App;
  /**
   * Direct application archive URL installed and launched for this session. Null when
   * the session uses an EAS Build or starts without an app.
   */
  applicationArchiveUrl?: Maybe<Scalars['String']['output']>;
  artifacts: Array<DeviceRunSessionArtifact>;
  /**
   * EAS Build installed and launched for this session. Null when the session uses
   * a direct application archive URL or starts without an app.
   */
  build?: Maybe<Build>;
  createdAt: Scalars['DateTime']['output'];
  /**
   * The simulator or emulator the session starts: the requested simulator device
   * name on iOS, or the AVD hardware profile id on Android, or the platform default
   * when none is requested. Older iOS sessions can hold a Simulator UDID. Null on
   * sessions created before it was saved.
   */
  deviceIdentifier?: Maybe<Scalars['String']['output']>;
  finishedAt?: Maybe<Scalars['DateTime']['output']>;
  /**
   * Whether the session lets at least one origin frame its preview or call its preview
   * host API (frameAncestors or corsOrigins). False on sessions created before
   * 2026-12-02, which did not save it.
   */
  hasEmbedOrigins: Scalars['Boolean']['output'];
  id: Scalars['ID']['output'];
  initiatingActor?: Maybe<Actor>;
  /**
   * Number of minutes without observed session activity after which the session
   * is stopped automatically. Null when the session has no idle timeout.
   */
  maxIdleTimeMinutes?: Maybe<Scalars['Int']['output']>;
  /**
   * Human-readable label set when the session is created or changed later with
   * updateDeviceRunSession. Null when the session has no name.
   */
  name?: Maybe<Scalars['String']['output']>;
  /**
   * The version of the package backing the device run session. Null means the session is
   * pinned to "latest" at the consumer side.
   */
  packageVersion?: Maybe<Scalars['String']['output']>;
  platform: AppPlatform;
  /**
   * Whether this session prefers public preview links and the preview host's Share button.
   * This preference does not change access to bearer links.
   */
  publicPreview: Scalars['Boolean']['output'];
  remoteConfig?: Maybe<DeviceRunSessionRemoteConfig>;
  startedAt?: Maybe<Scalars['DateTime']['output']>;
  status: DeviceRunSessionStatus;
  /** Free-form labels for grouping sessions, for example one per app variant. */
  tags: Array<Scalars['String']['output']>;
  turtleJobRun?: Maybe<JobRun>;
  type: DeviceRunSessionType;
  updatedAt: Scalars['DateTime']['output'];
};

export type DeviceRunSessionArtifact = {
  __typename?: 'DeviceRunSessionArtifact';
  createdAt: Scalars['DateTime']['output'];
  deviceRunSession: DeviceRunSession;
  downloadUrl: Scalars['String']['output'];
  fileSizeBytes?: Maybe<Scalars['Float']['output']>;
  filename: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  kind?: Maybe<Scalars['String']['output']>;
  metadata?: Maybe<Scalars['JSONObject']['output']>;
  name: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type DeviceRunSessionArtifactQuery = {
  __typename?: 'DeviceRunSessionArtifactQuery';
  byId: DeviceRunSessionArtifact;
};


export type DeviceRunSessionArtifactQuery_ByIdArgs = {
  deviceRunSessionArtifactId: Scalars['ID']['input'];
};

/**
 * Why a client stopped a session, as reported by that client. Recorded for analytics only
 * and never used for authorization.
 */
export enum DeviceRunSessionClientStopReason {
  /** The client stopped the session after a local failure. */
  ClientError = 'CLIENT_ERROR',
  /** The client gave up waiting for the session to be ready. */
  ClientStartupTimeout = 'CLIENT_STARTUP_TIMEOUT',
  /** A person or an agent asked for the stop. */
  UserStopped = 'USER_STOPPED'
}

/**
 * Where the virtual device's proxied network traffic exits to the internet. When
 * unset, all traffic exits from EAS infrastructure.
 */
export enum DeviceRunSessionEgress {
  /**
   * HTTP(S) requests that honor the device's system proxy exit through a reverse
   * tunnel to the machine running the EAS CLI egress client, so third parties see
   * that machine's public IP. Those requests fail while the client is disconnected.
   * Requests from libraries that bypass the system proxy are not covered and exit
   * from EAS infrastructure. The client must stay connected for the life of the
   * session.
   */
  Local = 'LOCAL'
}

export type DeviceRunSessionFilterInput = {
  /** Case-insensitive match anywhere in the session name. */
  name?: InputMaybe<Scalars['String']['input']>;
  platforms?: InputMaybe<Array<AppPlatform>>;
  statuses?: InputMaybe<Array<DeviceRunSessionStatus>>;
  /** Matches sessions carrying every listed tag. Case-insensitive. */
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
  types?: InputMaybe<Array<DeviceRunSessionType>>;
};

export type DeviceRunSessionMutation = {
  __typename?: 'DeviceRunSessionMutation';
  /** Create a device run session */
  createDeviceRunSession: DeviceRunSession;
  /**
   * Permanently delete a finished session and its artifacts. The backing job,
   * if present, must also have finished. Returns the deleted session ID.
   */
  deleteDeviceRunSession: DeleteDeviceRunSessionResult;
  /**
   * Ensure a device run session is stopped. Idempotent: if the session has already
   * finished, the existing session is returned unchanged (an ERRORED session stays
   * ERRORED).
   */
  ensureDeviceRunSessionStopped: DeviceRunSession;
  /**
   * Update a device run session name and tags, including on sessions
   * that have already finished.
   */
  updateDeviceRunSession: DeviceRunSession;
};


export type DeviceRunSessionMutation_CreateDeviceRunSessionArgs = {
  deviceRunSessionInput: CreateDeviceRunSessionInput;
};


export type DeviceRunSessionMutation_DeleteDeviceRunSessionArgs = {
  deviceRunSessionId: Scalars['ID']['input'];
};


export type DeviceRunSessionMutation_EnsureDeviceRunSessionStoppedArgs = {
  deviceRunSessionId: Scalars['ID']['input'];
  reason?: InputMaybe<DeviceRunSessionClientStopReason>;
};


export type DeviceRunSessionMutation_UpdateDeviceRunSessionArgs = {
  deviceRunSessionId: Scalars['ID']['input'];
  input: UpdateDeviceRunSessionInput;
};

/** Virtual device profiles available for new device run sessions. */
export type DeviceRunSessionProfiles = {
  __typename?: 'DeviceRunSessionProfiles';
  android: AndroidDeviceRunSessionProfiles;
  ios: IosDeviceRunSessionProfiles;
};

export type DeviceRunSessionQuery = {
  __typename?: 'DeviceRunSessionQuery';
  byId: DeviceRunSession;
  profiles: DeviceRunSessionProfiles;
};


export type DeviceRunSessionQuery_ByIdArgs = {
  deviceRunSessionId: Scalars['ID']['input'];
};

export type DeviceRunSessionRemoteConfig = AgentDeviceRunSessionRemoteConfig | AppiumRunSessionRemoteConfig | ArgentRunSessionRemoteConfig | ServeSimRunSessionRemoteConfig | WebPreviewOnlyRunSessionRemoteConfig;

/**
 * The client that sent a session creation request, as reported by that client. Recorded
 * for analytics only and never used for authorization.
 */
export enum DeviceRunSessionRequestOrigin {
  EasCli = 'EAS_CLI',
  Mcp = 'MCP',
  Website = 'WEBSITE'
}

export enum DeviceRunSessionResourceClass {
  Large = 'LARGE',
  Medium = 'MEDIUM'
}

export enum DeviceRunSessionStatus {
  Errored = 'ERRORED',
  InProgress = 'IN_PROGRESS',
  New = 'NEW',
  /** The session's job run waits in the queue for a worker. */
  Queued = 'QUEUED',
  /** A worker runs the session's job and prepares the virtual device. */
  Starting = 'STARTING',
  Stopped = 'STOPPED'
}

export enum DeviceRunSessionType {
  AgentDevice = 'AGENT_DEVICE',
  Appium = 'APPIUM',
  Argent = 'ARGENT',
  /** @deprecated Use WEB_PREVIEW_ONLY instead. */
  ServeSim = 'SERVE_SIM',
  /** A session accessed only through its web preview. */
  WebPreviewOnly = 'WEB_PREVIEW_ONLY'
}

export type DiscordUser = {
  __typename?: 'DiscordUser';
  discordIdentifier: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  metadata?: Maybe<DiscordUserMetadata>;
  userActor: UserActor;
};

export type DiscordUserMetadata = {
  __typename?: 'DiscordUserMetadata';
  discordAvatarUrl: Scalars['String']['output'];
  discordDiscriminator: Scalars['String']['output'];
  discordUsername: Scalars['String']['output'];
};

export type DiscordUserMutation = {
  __typename?: 'DiscordUserMutation';
  /** Delete a Discord User by ID */
  deleteDiscordUser: DeleteDiscordUserResult;
};


export type DiscordUserMutation_DeleteDiscordUserArgs = {
  id: Scalars['ID']['input'];
};

export enum DistributionType {
  Internal = 'INTERNAL',
  Simulator = 'SIMULATOR',
  Store = 'STORE'
}

export enum EasBuildBillingResourceClass {
  Large = 'LARGE',
  Medium = 'MEDIUM'
}

export type EasBuildDeprecationInfo = {
  __typename?: 'EASBuildDeprecationInfo';
  message: Scalars['String']['output'];
  type: EasBuildDeprecationInfoType;
};

export enum EasBuildDeprecationInfoType {
  Internal = 'INTERNAL',
  UserFacing = 'USER_FACING'
}

export enum EasBuildWaiverType {
  FastFailedBuild = 'FAST_FAILED_BUILD',
  SystemError = 'SYSTEM_ERROR'
}

export enum EasService {
  Builds = 'BUILDS',
  Jobs = 'JOBS',
  Mcp = 'MCP',
  Observe = 'OBSERVE',
  Simulator = 'SIMULATOR',
  Updates = 'UPDATES'
}

export enum EasServiceMetric {
  AssetsRequests = 'ASSETS_REQUESTS',
  BandwidthUsage = 'BANDWIDTH_USAGE',
  Builds = 'BUILDS',
  LocalBuilds = 'LOCAL_BUILDS',
  ManifestRequests = 'MANIFEST_REQUESTS',
  McpRequests = 'MCP_REQUESTS',
  ObserveEvents = 'OBSERVE_EVENTS',
  RunTime = 'RUN_TIME',
  SimulatorUsage = 'SIMULATOR_USAGE',
  UniqueUpdaters = 'UNIQUE_UPDATERS',
  UniqueUsers = 'UNIQUE_USERS'
}

export type EasTotalPlanEnablement = {
  __typename?: 'EASTotalPlanEnablement';
  total: Scalars['Int']['output'];
  unit?: Maybe<EasTotalPlanEnablementUnit>;
};

export enum EasTotalPlanEnablementUnit {
  Build = 'BUILD',
  Byte = 'BYTE',
  Concurrency = 'CONCURRENCY',
  Event = 'EVENT',
  Minute = 'MINUTE',
  Request = 'REQUEST',
  Updater = 'UPDATER',
  User = 'USER'
}

export type EditUpdateBranchInput = {
  appId?: InputMaybe<Scalars['ID']['input']>;
  id?: InputMaybe<Scalars['ID']['input']>;
  name?: InputMaybe<Scalars['String']['input']>;
  newName: Scalars['String']['input'];
};

export type EmbeddedUpdate = {
  __typename?: 'EmbeddedUpdate';
  build?: Maybe<Build>;
  channel: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  /** The manifest UUID baked into the binary by expo-updates at build time. */
  id: Scalars['ID']['output'];
  launchAsset: EmbeddedUpdateAsset;
  platform: AppPlatform;
  runtime?: Maybe<Runtime>;
  runtimeVersion: Scalars['String']['output'];
  /**
   * A short-lived signed URL for downloading this bundle's launch asset. Minted on access,
   * so only select it when the user is actually downloading.
   */
  signedAssetUrl: Scalars['String']['output'];
};

export type EmbeddedUpdateAsset = {
  __typename?: 'EmbeddedUpdateAsset';
  contentType: Scalars['String']['output'];
  fileSHA256: Scalars['String']['output'];
  fileSize: Scalars['Int']['output'];
  finalFileSize?: Maybe<Scalars['Int']['output']>;
  id: Scalars['ID']['output'];
  storageKey: Scalars['String']['output'];
};

export type EmbeddedUpdateAssetMutation = {
  __typename?: 'EmbeddedUpdateAssetMutation';
  /**
   * Returns a presigned POST URL for uploading an embedded update bundle.
   * Requires PUBLISH permission on the app.
   */
  getSignedEmbeddedUpdateAssetUploadSpecifications: EmbeddedUpdateAssetUploadSpec;
};


export type EmbeddedUpdateAssetMutation_GetSignedEmbeddedUpdateAssetUploadSpecificationsArgs = {
  appId: Scalars['ID']['input'];
  contentType: Scalars['String']['input'];
  embeddedUpdateId: Scalars['ID']['input'];
};

export type EmbeddedUpdateAssetUploadSpec = {
  __typename?: 'EmbeddedUpdateAssetUploadSpec';
  /** Form fields that must be included with the POST request alongside the file. */
  fields: Scalars['JSONObject']['output'];
  /** Presigned POST URL targeting the upload bucket. Valid for one hour. */
  presignedUrl: Scalars['String']['output'];
  /** Storage key (`{appId}/{embeddedUpdateId}`). Same key in both upload and destination buckets. */
  storageKey: Scalars['String']['output'];
};

export type EmbeddedUpdateFilterInput = {
  channel?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<AppPlatform>;
  runtimeVersion?: InputMaybe<Scalars['String']['input']>;
};

export type EmbeddedUpdateMutation = {
  __typename?: 'EmbeddedUpdateMutation';
  /**
   * Delete an embedded update by id. Best-effort: deleting an unknown id succeeds
   * (mirrors background deletion jobs). The linked asset row and underlying GCS
   * object are cleaned up via the entity's afterDelete trigger chain.
   */
  deleteEmbeddedUpdate: DeleteEmbeddedUpdateResult;
  /**
   * Register an embedded bundle as the launch asset for a given app/platform/channel.
   * Returns EMBEDDED_UPDATE_ASSET_NOT_AVAILABLE if the asset has not been finalized yet,
   * or EMBEDDED_UPDATE_ALREADY_EXISTS if an embedded update with this id is already registered.
   */
  uploadEmbeddedUpdate: EmbeddedUpdate;
};


export type EmbeddedUpdateMutation_DeleteEmbeddedUpdateArgs = {
  id: Scalars['ID']['input'];
};


export type EmbeddedUpdateMutation_UploadEmbeddedUpdateArgs = {
  input: UploadEmbeddedUpdateInput;
};

export type EmbeddedUpdateQuery = {
  __typename?: 'EmbeddedUpdateQuery';
  /**
   * Look up an embedded update by its id and the owning app's id.
   * Throws EMBEDDED_UPDATE_NOT_FOUND when no embedded update with this id exists on
   * the given app within the caller's account.
   */
  byId: EmbeddedUpdate;
};


export type EmbeddedUpdateQuery_ByIdArgs = {
  appId: Scalars['ID']['input'];
  embeddedUpdateId: Scalars['ID']['input'];
};

export enum EntityTypeName {
  AccountEntity = 'AccountEntity',
  AccountSsoConfigurationEntity = 'AccountSSOConfigurationEntity',
  AgentProviderConnectionEntity = 'AgentProviderConnectionEntity',
  AndroidAppCredentialsEntity = 'AndroidAppCredentialsEntity',
  AndroidKeystoreEntity = 'AndroidKeystoreEntity',
  AppEntity = 'AppEntity',
  AppStoreConnectApiKeyEntity = 'AppStoreConnectApiKeyEntity',
  AppStoreConnectAppEntity = 'AppStoreConnectAppEntity',
  AppleDeviceEntity = 'AppleDeviceEntity',
  AppleDistributionCertificateEntity = 'AppleDistributionCertificateEntity',
  AppleProvisioningProfileEntity = 'AppleProvisioningProfileEntity',
  AppleTeamEntity = 'AppleTeamEntity',
  BillingContractEntity = 'BillingContractEntity',
  BranchEntity = 'BranchEntity',
  ChannelEntity = 'ChannelEntity',
  ConvexProjectEntity = 'ConvexProjectEntity',
  ConvexTeamConnectionEntity = 'ConvexTeamConnectionEntity',
  CustomerEntity = 'CustomerEntity',
  /** @deprecated This entity type was deleted. Existing audit logs can still reference it. */
  EchoProjectEntity = 'EchoProjectEntity',
  /** @deprecated This entity type was deleted. Existing audit logs can still reference it. */
  EchoVersionEntity = 'EchoVersionEntity',
  EnvironmentVariableEntity = 'EnvironmentVariableEntity',
  GitHubAppInstallationEntity = 'GitHubAppInstallationEntity',
  GitHubAppRegistrationEntity = 'GitHubAppRegistrationEntity',
  GitHubRepositoryEntity = 'GitHubRepositoryEntity',
  GoogleServiceAccountKeyEntity = 'GoogleServiceAccountKeyEntity',
  IosAppCredentialsEntity = 'IosAppCredentialsEntity',
  LogRocketOrganizationEntity = 'LogRocketOrganizationEntity',
  LogRocketProjectEntity = 'LogRocketProjectEntity',
  PostHogOrganizationConnectionEntity = 'PostHogOrganizationConnectionEntity',
  PostHogProjectEntity = 'PostHogProjectEntity',
  SnapbackDeploymentEntity = 'SnapbackDeploymentEntity',
  StoreReviewSourceEntity = 'StoreReviewSourceEntity',
  SupabaseConnectionEntity = 'SupabaseConnectionEntity',
  SupabaseProjectEntity = 'SupabaseProjectEntity',
  UserInvitationEntity = 'UserInvitationEntity',
  UserPermissionEntity = 'UserPermissionEntity',
  VexoAccountConnectionEntity = 'VexoAccountConnectionEntity',
  VexoAppEntity = 'VexoAppEntity',
  WorkerCustomDomainEntity = 'WorkerCustomDomainEntity',
  WorkerDeploymentAliasEntity = 'WorkerDeploymentAliasEntity',
  WorkerEntity = 'WorkerEntity',
  WorkflowEntity = 'WorkflowEntity',
  WorkflowRevisionEntity = 'WorkflowRevisionEntity',
  WorkflowScheduleEntity = 'WorkflowScheduleEntity'
}

export type EnvironmentSecret = {
  __typename?: 'EnvironmentSecret';
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  type: EnvironmentSecretType;
  updatedAt: Scalars['DateTime']['output'];
};

export type EnvironmentSecretMutation = {
  __typename?: 'EnvironmentSecretMutation';
  /** Create an environment secret for an Account */
  createEnvironmentSecretForAccount: EnvironmentSecret;
  /** Create an environment secret for an App */
  createEnvironmentSecretForApp: EnvironmentSecret;
  /** Delete an environment secret */
  deleteEnvironmentSecret: DeleteEnvironmentSecretResult;
};


export type EnvironmentSecretMutation_CreateEnvironmentSecretForAccountArgs = {
  accountId: Scalars['String']['input'];
  environmentSecretData: CreateEnvironmentSecretInput;
};


export type EnvironmentSecretMutation_CreateEnvironmentSecretForAppArgs = {
  appId: Scalars['String']['input'];
  environmentSecretData: CreateEnvironmentSecretInput;
};


export type EnvironmentSecretMutation_DeleteEnvironmentSecretArgs = {
  id: Scalars['String']['input'];
};

export enum EnvironmentSecretType {
  FileBase64 = 'FILE_BASE64',
  String = 'STRING'
}

export type EnvironmentVariable = {
  __typename?: 'EnvironmentVariable';
  createdAt: Scalars['DateTime']['output'];
  environments?: Maybe<Array<Scalars['EnvironmentVariableEnvironment']['output']>>;
  fileName?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  isGlobal?: Maybe<Scalars['Boolean']['output']>;
  linkedEnvironments?: Maybe<Array<Scalars['EnvironmentVariableEnvironment']['output']>>;
  name: Scalars['String']['output'];
  scope: EnvironmentVariableScope;
  type: EnvironmentSecretType;
  updatedAt: Scalars['DateTime']['output'];
  value?: Maybe<Scalars['String']['output']>;
  visibility?: Maybe<EnvironmentVariableVisibility>;
};


export type EnvironmentVariable_LinkedEnvironmentsArgs = {
  appFullName?: InputMaybe<Scalars['String']['input']>;
  appId?: InputMaybe<Scalars['String']['input']>;
};


export type EnvironmentVariable_ValueArgs = {
  includeFileContent?: InputMaybe<Scalars['Boolean']['input']>;
};

export type EnvironmentVariableMutation = {
  __typename?: 'EnvironmentVariableMutation';
  /** Create bulk env variables for an Account */
  createBulkEnvironmentVariablesForAccount: Array<EnvironmentVariable>;
  /** Create bulk env variables for an App */
  createBulkEnvironmentVariablesForApp: Array<EnvironmentVariable>;
  /** Create an environment variable for an Account */
  createEnvironmentVariableForAccount: EnvironmentVariable;
  /** Create an environment variable for an App */
  createEnvironmentVariableForApp: EnvironmentVariable;
  /** Bulk delete environment variables */
  deleteBulkEnvironmentVariables: Array<DeleteEnvironmentVariableResult>;
  /** Delete an environment variable */
  deleteEnvironmentVariable: DeleteEnvironmentVariableResult;
  /** Bulk update environment variables */
  updateBulkEnvironmentVariables: Array<EnvironmentVariable>;
  /** Update an environment variable */
  updateEnvironmentVariable: EnvironmentVariable;
};


export type EnvironmentVariableMutation_CreateBulkEnvironmentVariablesForAccountArgs = {
  accountId: Scalars['ID']['input'];
  environmentVariablesData: Array<CreateSharedEnvironmentVariableInput>;
};


export type EnvironmentVariableMutation_CreateBulkEnvironmentVariablesForAppArgs = {
  appId: Scalars['ID']['input'];
  environmentVariablesData: Array<CreateEnvironmentVariableInput>;
};


export type EnvironmentVariableMutation_CreateEnvironmentVariableForAccountArgs = {
  accountId: Scalars['ID']['input'];
  environmentVariableData: CreateSharedEnvironmentVariableInput;
};


export type EnvironmentVariableMutation_CreateEnvironmentVariableForAppArgs = {
  appId: Scalars['ID']['input'];
  environmentVariableData: CreateEnvironmentVariableInput;
};


export type EnvironmentVariableMutation_DeleteBulkEnvironmentVariablesArgs = {
  ids: Array<Scalars['ID']['input']>;
};


export type EnvironmentVariableMutation_DeleteEnvironmentVariableArgs = {
  id: Scalars['ID']['input'];
};


export type EnvironmentVariableMutation_UpdateBulkEnvironmentVariablesArgs = {
  environmentVariablesData: Array<UpdateEnvironmentVariableInput>;
};


export type EnvironmentVariableMutation_UpdateEnvironmentVariableArgs = {
  environmentVariableData: UpdateEnvironmentVariableInput;
};

export enum EnvironmentVariableScope {
  Project = 'PROJECT',
  Shared = 'SHARED'
}

export enum EnvironmentVariableVisibility {
  Public = 'PUBLIC',
  Secret = 'SECRET',
  Sensitive = 'SENSITIVE'
}

export type EnvironmentVariableWithSecret = {
  __typename?: 'EnvironmentVariableWithSecret';
  apps: Array<App>;
  createdAt: Scalars['DateTime']['output'];
  environments?: Maybe<Array<Scalars['EnvironmentVariableEnvironment']['output']>>;
  fileName?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  isGlobal: Scalars['Boolean']['output'];
  linkedEnvironments?: Maybe<Array<Scalars['EnvironmentVariableEnvironment']['output']>>;
  name: Scalars['String']['output'];
  scope: EnvironmentVariableScope;
  sensitive: Scalars['Boolean']['output'];
  type: EnvironmentSecretType;
  updatedAt: Scalars['DateTime']['output'];
  value?: Maybe<Scalars['String']['output']>;
  visibility: EnvironmentVariableVisibility;
};


export type EnvironmentVariableWithSecret_LinkedEnvironmentsArgs = {
  appFullName?: InputMaybe<Scalars['String']['input']>;
  appId?: InputMaybe<Scalars['String']['input']>;
};


export type EnvironmentVariableWithSecret_ValueArgs = {
  includeFileContent?: InputMaybe<Scalars['Boolean']['input']>;
};

export type EstimatedOverageAndCost = {
  __typename?: 'EstimatedOverageAndCost';
  id: Scalars['ID']['output'];
  /** The limit, in units, allowed by this plan */
  limit: Scalars['Float']['output'];
  metadata?: Maybe<AccountUsageMetadata>;
  metricType: UsageMetricType;
  service: EasService;
  serviceMetric: EasServiceMetric;
  /** Total cost of this particular metric, in cents */
  totalCost: Scalars['Int']['output'];
  value: Scalars['Float']['output'];
};

export type EstimatedUsage = {
  __typename?: 'EstimatedUsage';
  id: Scalars['ID']['output'];
  jobTypeBreakdown?: Maybe<EstimatedUsageJobTypeBreakdown>;
  limit: Scalars['Float']['output'];
  metricType: UsageMetricType;
  platformBreakdown?: Maybe<EstimatedUsagePlatformBreakdown>;
  service: EasService;
  serviceMetric: EasServiceMetric;
  value: Scalars['Float']['output'];
};

export type EstimatedUsageJobTypeBreakdown = {
  __typename?: 'EstimatedUsageJobTypeBreakdown';
  other: Scalars['Float']['output'];
  simulator: Scalars['Float']['output'];
  workflows: Scalars['Float']['output'];
};

export type EstimatedUsagePlatformBreakdown = {
  __typename?: 'EstimatedUsagePlatformBreakdown';
  android: EstimatedUsagePlatformDetail;
  ios: EstimatedUsagePlatformDetail;
};

export type EstimatedUsagePlatformDetail = {
  __typename?: 'EstimatedUsagePlatformDetail';
  limit: Scalars['Float']['output'];
  value: Scalars['Float']['output'];
};

export type ExitInterviewBeginChatTurnInput = {
  accountId: Scalars['ID']['input'];
};

export type ExitInterviewBeginChatTurnResult = {
  __typename?: 'ExitInterviewBeginChatTurnResult';
  ok: Scalars['Boolean']['output'];
};

export type ExitInterviewCompleteInput = {
  accountId: Scalars['ID']['input'];
  conversationId: Scalars['ID']['input'];
  messages: Array<ExitInterviewMessageInput>;
  outcome: ExitInterviewOutcome;
  /**
   * Optional classification tags. Present when the website's tagging call
   * succeeded; omitted when it failed or when the user dismissed without
   * engaging. When present, drives the conversation-tagged event and the
   * tagged Slack notification.
   */
  tags?: InputMaybe<ExitInterviewTagsInput>;
};

export type ExitInterviewCompleteResult = {
  __typename?: 'ExitInterviewCompleteResult';
  success: Scalars['Boolean']['output'];
};

export type ExitInterviewFeedbackInput = {
  accountId: Scalars['ID']['input'];
  conversationId: Scalars['ID']['input'];
  feedback: Scalars['String']['input'];
  outcome: ExitInterviewOutcome;
};

export type ExitInterviewFeedbackResult = {
  __typename?: 'ExitInterviewFeedbackResult';
  success: Scalars['Boolean']['output'];
};

export type ExitInterviewMessageInput = {
  content: Scalars['String']['input'];
  /**
   * English translation of content, for the Slack transcript. Omitted when
   * content is already in English.
   */
  englishTranslation?: InputMaybe<Scalars['String']['input']>;
  role: ExitInterviewMessageRole;
};

export enum ExitInterviewMessageRole {
  Assistant = 'ASSISTANT',
  User = 'USER'
}

export type ExitInterviewMutation = {
  __typename?: 'ExitInterviewMutation';
  /**
   * Gate a chat turn before the website route calls OpenAI. Enforces
   * authorization (account admin), eligibility (active paid subscription,
   * not cancelling), and a per-user rate limit (30 turns/hour). The
   * website's /api/exit-interview/chat route calls this server-to-server
   * on every turn; failures map to HTTP 4xx and abort the stream before
   * any OpenAI tokens are spent.
   */
  beginChatTurn: ExitInterviewBeginChatTurnResult;
  /**
   * Mark a treatment-variant exit-interview chat conversation complete. Emits
   * the conversation-completed event to RudderStack with the full transcript.
   * If the transcript carries at least one server-signed assistant turn (i.e.
   * the user actually engaged the bot), fans out the raw transcript to Slack.
   * If the client also provides tags, emits a separate conversation-tagged
   * event and a tagged Slack notification. Control-variant one-shot feedback
   * goes through submitFeedback.
   */
  complete: ExitInterviewCompleteResult;
  /**
   * Record a control-variant one-shot feedback submission. Emits the
   * feedback-submitted event to RudderStack. No Slack notification, no
   * tagging — those pipelines are scoped to the treatment chat flow via
   * complete.
   */
  submitFeedback: ExitInterviewFeedbackResult;
};


export type ExitInterviewMutation_BeginChatTurnArgs = {
  input: ExitInterviewBeginChatTurnInput;
};


export type ExitInterviewMutation_CompleteArgs = {
  input: ExitInterviewCompleteInput;
};


export type ExitInterviewMutation_SubmitFeedbackArgs = {
  input: ExitInterviewFeedbackInput;
};

export enum ExitInterviewOutcome {
  CancelledImmediately = 'CANCELLED_IMMEDIATELY',
  ContinuedToStripe = 'CONTINUED_TO_STRIPE',
  Dismissed = 'DISMISSED',
  KeptPlan = 'KEPT_PLAN'
}

/**
 * Tags produced by the website's churn-classification step. The website runs
 * this synchronously before calling complete, then forwards the structured
 * result. Allowed category / sentiment values are enforced by the resolver.
 */
export type ExitInterviewTagsInput = {
  actionableInsight: Scalars['Boolean']['input'];
  category: Scalars['String']['input'];
  competitorMention?: InputMaybe<Scalars['String']['input']>;
  confidence?: InputMaybe<Scalars['String']['input']>;
  productArea?: InputMaybe<Scalars['String']['input']>;
  sentiment: Scalars['String']['input'];
  summary?: InputMaybe<Scalars['String']['input']>;
};

export enum Experiment {
  Orbit = 'ORBIT'
}

export type ExperimentationQuery = {
  __typename?: 'ExperimentationQuery';
  /**
   * Get account experimentation config for account-level A/B testing.
   * All users in the same account will be bucketed together.
   */
  accountConfig: Scalars['JSONObject']['output'];
  /** Get device experimentation config */
  deviceConfig: Scalars['JSONObject']['output'];
  /** Get experimentation unit to use for device experiments. In this case, it is the IP address. */
  deviceExperimentationUnit: Scalars['ID']['output'];
  /** Get user experimentation config */
  userConfig: Scalars['JSONObject']['output'];
};

export type ExpoGoBuildQuery = {
  __typename?: 'ExpoGoBuildQuery';
  repackConfiguration: ExpoGoProjectConfiguration;
  supportedSdkVersionKeys: Array<Scalars['String']['output']>;
  supportedSdkVersions: Array<ExpoGoSdkVersion>;
};


export type ExpoGoBuildQuery_RepackConfigurationArgs = {
  input: ExpoGoRepackInput;
};

export type ExpoGoProjectConfiguration = {
  __typename?: 'ExpoGoProjectConfiguration';
  files: Array<ExpoGoProjectFile>;
  sdkVersion: Scalars['String']['output'];
};

export type ExpoGoProjectFile = {
  __typename?: 'ExpoGoProjectFile';
  fileContents: Scalars['String']['output'];
  fileName: Scalars['String']['output'];
};

export type ExpoGoRepackInput = {
  appId: Scalars['ID']['input'];
  appName?: InputMaybe<Scalars['String']['input']>;
  ascAppId: Scalars['String']['input'];
  bundleId: Scalars['String']['input'];
  sdkVersion?: InputMaybe<Scalars['String']['input']>;
};

export type ExpoGoSdkVersion = {
  __typename?: 'ExpoGoSdkVersion';
  isBeta: Scalars['Boolean']['output'];
  isDeprecated: Scalars['Boolean']['output'];
  isLatest: Scalars['Boolean']['output'];
  sdkVersion: Scalars['String']['output'];
  sourceIpaUrl: Scalars['String']['output'];
};

export type ExpoServicesAppNotificationRegistration = {
  __typename?: 'ExpoServicesAppNotificationRegistration';
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  maskedExpoPushToken: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type ExpoServicesAppNotificationRegistrationInput = {
  expoPushToken: Scalars['String']['input'];
};

export type ExpoServicesAppNotificationRegistrationMutation = {
  __typename?: 'ExpoServicesAppNotificationRegistrationMutation';
  register: ExpoServicesAppNotificationRegistration;
  unregister: ExpoServicesAppNotificationRegistration;
};


export type ExpoServicesAppNotificationRegistrationMutation_RegisterArgs = {
  input: ExpoServicesAppNotificationRegistrationInput;
};


export type ExpoServicesAppNotificationRegistrationMutation_UnregisterArgs = {
  id: Scalars['ID']['input'];
};

export type FcmSnippet = FcmSnippetLegacy | FcmSnippetV1;

export type FcmSnippetLegacy = {
  __typename?: 'FcmSnippetLegacy';
  firstFourCharacters: Scalars['String']['output'];
  lastFourCharacters: Scalars['String']['output'];
};

export type FcmSnippetV1 = {
  __typename?: 'FcmSnippetV1';
  clientId?: Maybe<Scalars['String']['output']>;
  keyId: Scalars['String']['output'];
  projectId: Scalars['String']['output'];
  serviceAccountEmail: Scalars['String']['output'];
};

export enum Feature {
  /** Priority Builds */
  Builds = 'BUILDS',
  /** Funds support for open source development */
  OpenSource = 'OPEN_SOURCE',
  /** Top Tier Support */
  Support = 'SUPPORT',
  /** Share access to projects */
  Teams = 'TEAMS'
}

export type FinalizeGitHubAppRegistrationInput = {
  code: Scalars['String']['input'];
  state: Scalars['String']['input'];
};

export type Fingerprint = {
  __typename?: 'Fingerprint';
  app: App;
  buildCount: Scalars['Int']['output'];
  builds: AppBuildsConnection;
  createdAt: Scalars['DateTime']['output'];
  debugInfoUrl?: Maybe<Scalars['String']['output']>;
  hash: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  source?: Maybe<FingerprintSource>;
  updateCount: Scalars['Int']['output'];
  updatedAt: Scalars['DateTime']['output'];
  updates: AppUpdatesConnection;
};


export type Fingerprint_BuildsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<FingerprintBuildsFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type Fingerprint_UpdatesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

export type FingerprintBuildsFilterInput = {
  channel?: InputMaybe<Scalars['String']['input']>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  distributions?: InputMaybe<Array<DistributionType>>;
  platforms?: InputMaybe<Array<AppPlatform>>;
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
};

export type FingerprintFilterInput = {
  hashes?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type FingerprintInfo = {
  fingerprintHash: Scalars['String']['input'];
  fingerprintSource: FingerprintSourceInput;
};

export type FingerprintInfoGroup = {
  android?: InputMaybe<FingerprintInfo>;
  ios?: InputMaybe<FingerprintInfo>;
  web?: InputMaybe<FingerprintInfo>;
};

export type FingerprintMutation = {
  __typename?: 'FingerprintMutation';
  /** Create or get an existing fingerprint for an App */
  createOrGetExistingFingerprint: Fingerprint;
};


export type FingerprintMutation_CreateOrGetExistingFingerprintArgs = {
  appId: Scalars['ID']['input'];
  fingerprintData: CreateFingerprintInput;
};

export type FingerprintSource = {
  __typename?: 'FingerprintSource';
  bucketKey: Scalars['String']['output'];
  isDebugFingerprint?: Maybe<Scalars['Boolean']['output']>;
  type: FingerprintSourceType;
};

export type FingerprintSourceInput = {
  bucketKey?: InputMaybe<Scalars['String']['input']>;
  isDebugFingerprint?: InputMaybe<Scalars['Boolean']['input']>;
  type?: InputMaybe<FingerprintSourceType>;
};

export enum FingerprintSourceType {
  Gcs = 'GCS'
}

export type FutureSubscription = {
  __typename?: 'FutureSubscription';
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  meteredBillingStatus: MeteredBillingStatus;
  planId: Scalars['String']['output'];
  recurringCents?: Maybe<Scalars['Int']['output']>;
  startDate: Scalars['DateTime']['output'];
};

export type GenerateLogRocketOrganizationLinkResult = {
  __typename?: 'GenerateLogRocketOrganizationLinkResult';
  url: Scalars['String']['output'];
};

export type GenerateLogRocketOrganizationLinkingUrlInput = {
  accountId: Scalars['ID']['input'];
  callbackUrl: Scalars['String']['input'];
};

export type GenerateLogRocketReplayTokenResult = {
  __typename?: 'GenerateLogRocketReplayTokenResult';
  orgSlug: Scalars['String']['output'];
  replayToken: Scalars['String']['output'];
};

export type GenerateSentryTokenResult = {
  __typename?: 'GenerateSentryTokenResult';
  installationId: Scalars['ID']['output'];
  orgSlug: Scalars['String']['output'];
  token: Scalars['String']['output'];
};

export type GetSignedAssetUploadSpecificationsResult = {
  __typename?: 'GetSignedAssetUploadSpecificationsResult';
  specifications: Array<Scalars['String']['output']>;
};

export enum GitHubAppEnvironment {
  Development = 'DEVELOPMENT',
  Production = 'PRODUCTION',
  Staging = 'STAGING'
}

export type GitHubAppInstallation = {
  __typename?: 'GitHubAppInstallation';
  /** The Expo account that owns the installation entity. */
  account: Account;
  actor?: Maybe<Actor>;
  id: Scalars['ID']['output'];
  installationIdentifier: Scalars['Int']['output'];
  metadata: GitHubAppInstallationMetadata;
  /**
   * The GitHub Enterprise registration this installation belongs to, or null for the default
   * github.com app.
   */
  registration?: Maybe<GitHubAppRegistration>;
};

export enum GitHubAppInstallationAccountType {
  Organization = 'ORGANIZATION',
  User = 'USER'
}

export type GitHubAppInstallationMetadata = {
  __typename?: 'GitHubAppInstallationMetadata';
  githubAccountAvatarUrl?: Maybe<Scalars['String']['output']>;
  /** The login of the GitHub account that owns the installation. Not the display name. */
  githubAccountName?: Maybe<Scalars['String']['output']>;
  githubAccountType?: Maybe<GitHubAppInstallationAccountType>;
  installationStatus: GitHubAppInstallationStatus;
};

export type GitHubAppInstallationMutation = {
  __typename?: 'GitHubAppInstallationMutation';
  /** Create a GitHub App installation for an Account */
  createGitHubAppInstallationForAccount: GitHubAppInstallation;
  /** Delete a GitHub App installation by ID */
  deleteGitHubAppInstallation: GitHubAppInstallation;
};


export type GitHubAppInstallationMutation_CreateGitHubAppInstallationForAccountArgs = {
  githubAppInstallationData: CreateGitHubAppInstallationInput;
};


export type GitHubAppInstallationMutation_DeleteGitHubAppInstallationArgs = {
  githubAppInstallationId: Scalars['ID']['input'];
};

export enum GitHubAppInstallationStatus {
  Active = 'ACTIVE',
  NotInstalled = 'NOT_INSTALLED',
  Suspended = 'SUSPENDED'
}

export type GitHubAppMutation = {
  __typename?: 'GitHubAppMutation';
  /** Create a GitHub build for an app. Returns the ID of the background job receipt. Use BackgroundJobReceiptQuery to get the status of the job. */
  createGitHubBuild: BackgroundJobReceipt;
};


export type GitHubAppMutation_CreateGitHubBuildArgs = {
  buildInput: GitHubBuildInput;
};

export type GitHubAppQuery = {
  __typename?: 'GitHubAppQuery';
  appIdentifier: Scalars['String']['output'];
  clientIdentifier: Scalars['String']['output'];
  environment: GitHubAppEnvironment;
  installation: GitHubAppInstallation;
  name: Scalars['String']['output'];
};


export type GitHubAppQuery_InstallationArgs = {
  id: Scalars['ID']['input'];
};

/** A GitHub App Expo can act through. */
export type GitHubAppRegistration = {
  __typename?: 'GitHubAppRegistration';
  /** The Expo account that owns this registration, or null for the default github.com app. */
  account?: Maybe<Account>;
  /**
   * Installations visible to the viewer's GitHub user, or null when the viewer's GitHub
   * authorization for this registration could not be used. The accompanying error says why.
   */
  appInstallationsForViewer?: Maybe<Array<AccessibleGitHubAppInstallation>>;
  /** URL of the app's page on its GitHub instance, e.g. https://github.example.com/github-apps/expo. */
  githubAppUrl: Scalars['String']['output'];
  /** Public OAuth client id of the GHE app. */
  githubClientIdentifier: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  /** Origin of the GitHub instance. */
  origin: Scalars['String']['output'];
  /** Repositories the viewer's GitHub user can reach through the given installation. */
  repositoriesForViewer: GitHubAppRegistrationRepositoriesConnection;
  /** The GHE app slug. */
  slug: Scalars['String']['output'];
};


/** A GitHub App Expo can act through. */
export type GitHubAppRegistration_RepositoriesForViewerArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  first: Scalars['Int']['input'];
  installationIdentifier: Scalars['Int']['input'];
};

/** Registration data for the GitHub App manifest flow. */
export type GitHubAppRegistrationManifest = {
  __typename?: 'GitHubAppRegistrationManifest';
  githubManifestCreateUrl: Scalars['String']['output'];
  manifestJson: Scalars['String']['output'];
  state: Scalars['String']['output'];
};

export type GitHubAppRegistrationMutation = {
  __typename?: 'GitHubAppRegistrationMutation';
  /**
   * Deletes a GitHub Enterprise app registration. Installations of the app and repository links
   * made through it are removed as well. The app itself remains on the GitHub Enterprise instance
   * and must be deleted there separately.
   */
  deleteGitHubAppRegistration: GitHubAppRegistration;
  /**
   * Finalizes a GitHub App registration after the GHE instance redirects back with a temporary
   * code. Exchanges the code for the app's credentials and stores the registration.
   */
  finalizeGitHubAppRegistration: GitHubAppRegistration;
  /**
   * Starts a GitHub App registration on a GHE instance via the app manifest flow. Returns the
   * manifest for the browser to submit.
   */
  startGitHubAppRegistration: GitHubAppRegistrationManifest;
};


export type GitHubAppRegistrationMutation_DeleteGitHubAppRegistrationArgs = {
  githubAppRegistrationId: Scalars['ID']['input'];
};


export type GitHubAppRegistrationMutation_FinalizeGitHubAppRegistrationArgs = {
  input: FinalizeGitHubAppRegistrationInput;
};


export type GitHubAppRegistrationMutation_StartGitHubAppRegistrationArgs = {
  input: StartGitHubAppRegistrationInput;
};

export type GitHubAppRegistrationQuery = {
  __typename?: 'GitHubAppRegistrationQuery';
  byId: GitHubAppRegistration;
};


export type GitHubAppRegistrationQuery_ByIdArgs = {
  githubAppRegistrationId: Scalars['ID']['input'];
};

export type GitHubAppRegistrationRepositoriesConnection = {
  __typename?: 'GitHubAppRegistrationRepositoriesConnection';
  edges: Array<GitHubAppRegistrationRepositoryEdge>;
  pageInfo: PageInfo;
};

export type GitHubAppRegistrationRepositoryEdge = {
  __typename?: 'GitHubAppRegistrationRepositoryEdge';
  cursor: Scalars['String']['output'];
  node: AccessibleGitHubRepository;
};

export type GitHubBuildInput = {
  appId: Scalars['ID']['input'];
  autoSubmit?: InputMaybe<Scalars['Boolean']['input']>;
  baseDirectory?: InputMaybe<Scalars['String']['input']>;
  buildProfile: Scalars['String']['input'];
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  gitRef: Scalars['String']['input'];
  platform: AppPlatform;
  /** Refresh the ad hoc provisioning profile before building. Supported for iOS builds with a build profile that uses internal distribution and remote credentials. */
  refreshAdHocProvisioningProfile?: InputMaybe<Scalars['Boolean']['input']>;
  submitProfile?: InputMaybe<Scalars['String']['input']>;
};

export type GitHubBuildTrigger = {
  __typename?: 'GitHubBuildTrigger';
  app: App;
  autoSubmit: Scalars['Boolean']['output'];
  buildProfile: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  environment?: Maybe<Scalars['EnvironmentVariableEnvironment']['output']>;
  executionBehavior: GitHubBuildTriggerExecutionBehavior;
  id: Scalars['ID']['output'];
  isActive: Scalars['Boolean']['output'];
  lastRunAt?: Maybe<Scalars['DateTime']['output']>;
  lastRunBuild?: Maybe<Build>;
  lastRunErrorCode?: Maybe<Scalars['String']['output']>;
  lastRunErrorMessage?: Maybe<Scalars['String']['output']>;
  lastRunStatus?: Maybe<GitHubBuildTriggerRunStatus>;
  platform: AppPlatform;
  sourcePattern: Scalars['String']['output'];
  submitProfile?: Maybe<Scalars['String']['output']>;
  targetPattern?: Maybe<Scalars['String']['output']>;
  type: GitHubBuildTriggerType;
  updatedAt: Scalars['DateTime']['output'];
};

export enum GitHubBuildTriggerExecutionBehavior {
  Always = 'ALWAYS',
  BaseDirectoryChanged = 'BASE_DIRECTORY_CHANGED'
}

export type GitHubBuildTriggerMutation = {
  __typename?: 'GitHubBuildTriggerMutation';
  /** Create GitHub build trigger for an App */
  createGitHubBuildTrigger: GitHubBuildTrigger;
  /** Delete GitHub build trigger by ID */
  deleteGitHubBuildTrigger: GitHubBuildTrigger;
  /** Update a GitHub build trigger by ID */
  updateGitHubBuildTrigger: GitHubBuildTrigger;
};


export type GitHubBuildTriggerMutation_CreateGitHubBuildTriggerArgs = {
  githubBuildTriggerData: CreateGitHubBuildTriggerInput;
};


export type GitHubBuildTriggerMutation_DeleteGitHubBuildTriggerArgs = {
  githubBuildTriggerId: Scalars['ID']['input'];
};


export type GitHubBuildTriggerMutation_UpdateGitHubBuildTriggerArgs = {
  githubBuildTriggerData: UpdateGitHubBuildTriggerInput;
  githubBuildTriggerId: Scalars['ID']['input'];
};

export enum GitHubBuildTriggerRunStatus {
  Errored = 'ERRORED',
  Success = 'SUCCESS'
}

export enum GitHubBuildTriggerType {
  PullRequestUpdated = 'PULL_REQUEST_UPDATED',
  PushToBranch = 'PUSH_TO_BRANCH',
  TagUpdated = 'TAG_UPDATED'
}

export enum GitHubJobRunJobType {
  PublishUpdate = 'PUBLISH_UPDATE'
}

export type GitHubJobRunTrigger = {
  __typename?: 'GitHubJobRunTrigger';
  app: App;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  isActive: Scalars['Boolean']['output'];
  jobType?: Maybe<GitHubJobRunJobType>;
  lastRunAt?: Maybe<Scalars['DateTime']['output']>;
  lastRunErrorCode?: Maybe<Scalars['String']['output']>;
  lastRunErrorMessage?: Maybe<Scalars['String']['output']>;
  lastRunStatus?: Maybe<GitHubJobRunTriggerRunStatus>;
  sourcePattern: Scalars['String']['output'];
  targetPattern?: Maybe<Scalars['String']['output']>;
  triggerType: GitHubJobRunTriggerType;
};

export type GitHubJobRunTriggerMutation = {
  __typename?: 'GitHubJobRunTriggerMutation';
  createGitHubJobRunTrigger: GitHubJobRunTrigger;
  deleteGitHubJobRunTrigger: GitHubJobRunTrigger;
  updateGitHubJobRunTrigger: GitHubJobRunTrigger;
};


export type GitHubJobRunTriggerMutation_CreateGitHubJobRunTriggerArgs = {
  gitHubJobRunTriggerData: CreateGitHubJobRunTriggerInput;
};


export type GitHubJobRunTriggerMutation_DeleteGitHubJobRunTriggerArgs = {
  gitHubJobRunTriggerId: Scalars['ID']['input'];
};


export type GitHubJobRunTriggerMutation_UpdateGitHubJobRunTriggerArgs = {
  gitHubJobRunTriggerData: UpdateGitHubJobRunTriggerInput;
  gitHubJobRunTriggerId: Scalars['ID']['input'];
};

export enum GitHubJobRunTriggerRunStatus {
  Errored = 'ERRORED',
  Success = 'SUCCESS'
}

export enum GitHubJobRunTriggerType {
  PullRequestUpdated = 'PULL_REQUEST_UPDATED',
  PushToBranch = 'PUSH_TO_BRANCH'
}

export type GitHubRepository = {
  __typename?: 'GitHubRepository';
  app: App;
  branchesForViewer?: Maybe<Array<Scalars['String']['output']>>;
  createdAt: Scalars['DateTime']['output'];
  githubAppInstallation: GitHubAppInstallation;
  githubRepositoryIdentifier: Scalars['Int']['output'];
  githubRepositoryUrl?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  metadata: GitHubRepositoryMetadata;
  nodeIdentifier: Scalars['String']['output'];
};

export type GitHubRepositoryMetadata = {
  __typename?: 'GitHubRepositoryMetadata';
  defaultBranch: Scalars['String']['output'];
  githubRepoDescription?: Maybe<Scalars['String']['output']>;
  githubRepoName: Scalars['String']['output'];
  githubRepoOwnerName: Scalars['String']['output'];
  githubRepoUrl: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  lastPushed: Scalars['DateTime']['output'];
  lastUpdated: Scalars['DateTime']['output'];
  private: Scalars['Boolean']['output'];
};

export type GitHubRepositoryMutation = {
  __typename?: 'GitHubRepositoryMutation';
  /** Configure EAS by pushing a commit to the default branch which updates or creates app.json, eas.json, and installs necessary dependencies. */
  configureEAS: BackgroundJobReceipt;
  /** Create a GitHub repository for an App */
  createGitHubRepository: GitHubRepository;
  /** Delete a GitHub repository by ID in the background */
  scheduleGitHubRepositoryDeletion: BackgroundJobReceipt;
};


export type GitHubRepositoryMutation_ConfigureEasArgs = {
  githubRepositoryId: Scalars['ID']['input'];
};


export type GitHubRepositoryMutation_CreateGitHubRepositoryArgs = {
  githubRepositoryData: CreateGitHubRepositoryInput;
};


export type GitHubRepositoryMutation_ScheduleGitHubRepositoryDeletionArgs = {
  githubRepositoryId: Scalars['ID']['input'];
};

export type GitHubRepositorySettings = {
  __typename?: 'GitHubRepositorySettings';
  app: App;
  baseDirectory: Scalars['String']['output'];
  id: Scalars['ID']['output'];
};

export type GitHubRepositorySettingsMutation = {
  __typename?: 'GitHubRepositorySettingsMutation';
  /** Create GitHub repository settings for an App */
  createGitHubRepositorySettings: GitHubRepositorySettings;
  /** Delete GitHub repository settings by ID */
  deleteGitHubRepositorySettings: GitHubRepositorySettings;
  /** Update GitHub repository settings */
  updateGitHubRepositorySettings: GitHubRepositorySettings;
};


export type GitHubRepositorySettingsMutation_CreateGitHubRepositorySettingsArgs = {
  githubRepositorySettingsData: CreateGitHubRepositorySettingsInput;
};


export type GitHubRepositorySettingsMutation_DeleteGitHubRepositorySettingsArgs = {
  githubRepositorySettingsId: Scalars['ID']['input'];
};


export type GitHubRepositorySettingsMutation_UpdateGitHubRepositorySettingsArgs = {
  githubRepositorySettingsData: UpdateGitHubRepositorySettingsInput;
  githubRepositorySettingsId: Scalars['ID']['input'];
};

export type GitHubUser = {
  __typename?: 'GitHubUser';
  githubUserIdentifier: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  metadata?: Maybe<GitHubUserMetadata>;
  registration?: Maybe<GitHubAppRegistration>;
  userActor: UserActor;
};

export type GitHubUserMetadata = {
  __typename?: 'GitHubUserMetadata';
  avatarUrl: Scalars['String']['output'];
  login: Scalars['String']['output'];
  name?: Maybe<Scalars['String']['output']>;
  url: Scalars['String']['output'];
};

export type GitHubUserMutation = {
  __typename?: 'GitHubUserMutation';
  /** Delete a GitHub User by ID */
  deleteGitHubUser: DeleteGitHubUserResult;
};


export type GitHubUserMutation_DeleteGitHubUserArgs = {
  id: Scalars['ID']['input'];
};

export type GoogleServiceAccountKey = {
  __typename?: 'GoogleServiceAccountKey';
  account: Account;
  clientEmail: Scalars['String']['output'];
  clientIdentifier: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  keyJson: Scalars['String']['output'];
  privateKeyIdentifier: Scalars['String']['output'];
  projectIdentifier: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type GoogleServiceAccountKeyInput = {
  jsonKey: Scalars['JSONObject']['input'];
};

export type GoogleServiceAccountKeyMutation = {
  __typename?: 'GoogleServiceAccountKeyMutation';
  /** Create a Google Service Account Key */
  createGoogleServiceAccountKey: GoogleServiceAccountKey;
  /** Delete a Google Service Account Key */
  deleteGoogleServiceAccountKey: DeleteGoogleServiceAccountKeyResult;
};


export type GoogleServiceAccountKeyMutation_CreateGoogleServiceAccountKeyArgs = {
  accountId: Scalars['ID']['input'];
  googleServiceAccountKeyInput: GoogleServiceAccountKeyInput;
};


export type GoogleServiceAccountKeyMutation_DeleteGoogleServiceAccountKeyArgs = {
  id: Scalars['ID']['input'];
};

export type GoogleServiceAccountKeyQuery = {
  __typename?: 'GoogleServiceAccountKeyQuery';
  byId: GoogleServiceAccountKey;
};


export type GoogleServiceAccountKeyQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

/**
 * The value field is always sent from the client as a string,
 * and then it's parsed server-side according to the filterType
 */
export type InsightsFilter = {
  filterType: InsightsFilterType;
  value: Scalars['String']['input'];
};

export enum InsightsFilterType {
  Platform = 'PLATFORM'
}

export type InsightsTimespan = {
  end: Scalars['DateTime']['input'];
  start: Scalars['DateTime']['input'];
};

export type Invoice = {
  __typename?: 'Invoice';
  /** The total amount due for the invoice, in cents */
  amountDue: Scalars['Int']['output'];
  /** The total amount that has been paid, considering any discounts or account credit. Value is in cents. */
  amountPaid: Scalars['Int']['output'];
  /** The total amount that needs to be paid, considering any discounts or account credit. Value is in cents. */
  amountRemaining: Scalars['Int']['output'];
  discount?: Maybe<InvoiceDiscount>;
  id: Scalars['ID']['output'];
  lineItems: Array<InvoiceLineItem>;
  period: InvoicePeriod;
  startingBalance: Scalars['Int']['output'];
  subtotal: Scalars['Int']['output'];
  total: Scalars['Int']['output'];
  totalDiscountedAmount: Scalars['Int']['output'];
};

export type InvoiceDiscount = {
  __typename?: 'InvoiceDiscount';
  /** The coupon's discount value, in percentage or in dollar amount */
  amount: Scalars['Int']['output'];
  duration: Scalars['String']['output'];
  durationInMonths?: Maybe<Scalars['Int']['output']>;
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  type: InvoiceDiscountType;
};

export enum InvoiceDiscountType {
  Amount = 'AMOUNT',
  Percentage = 'PERCENTAGE'
}

export type InvoiceLineItem = {
  __typename?: 'InvoiceLineItem';
  /** Line-item amount in cents */
  amount: Scalars['Int']['output'];
  description: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  metadata: Scalars['JSONObject']['output'];
  period: InvoicePeriod;
  price?: Maybe<StripePrice>;
  proration: Scalars['Boolean']['output'];
  quantity: Scalars['Int']['output'];
  /** The unit amount excluding tax, in cents */
  unitAmountExcludingTax?: Maybe<Scalars['Float']['output']>;
};

export type InvoicePeriod = {
  __typename?: 'InvoicePeriod';
  end: Scalars['DateTime']['output'];
  start: Scalars['DateTime']['output'];
};

export type InvoiceQuery = {
  __typename?: 'InvoiceQuery';
  /**
   * Previews the invoice for the specified number of additional concurrencies.
   * This is the total number of concurrencies the customer wishes to purchase
   * on top of their base plan, not the relative change in concurrencies
   * the customer wishes to make. For example, specify "3" if the customer has
   * two add-on concurrencies and wishes to purchase one more.
   */
  previewInvoiceForAdditionalConcurrenciesCountUpdate?: Maybe<Invoice>;
  /** Preview an upgrade subscription invoice, with proration */
  previewInvoiceForSubscriptionUpdate: Invoice;
};


export type InvoiceQuery_PreviewInvoiceForAdditionalConcurrenciesCountUpdateArgs = {
  accountID: Scalars['ID']['input'];
  additionalConcurrenciesCount: Scalars['Int']['input'];
};


export type InvoiceQuery_PreviewInvoiceForSubscriptionUpdateArgs = {
  accountId: Scalars['String']['input'];
  couponCode?: InputMaybe<Scalars['String']['input']>;
  newPlanIdentifier: Scalars['String']['input'];
};

export type IosAppBuildCredentials = {
  __typename?: 'IosAppBuildCredentials';
  distributionCertificate?: Maybe<AppleDistributionCertificate>;
  id: Scalars['ID']['output'];
  iosAppCredentials: IosAppCredentials;
  iosDistributionType: IosDistributionType;
  provisioningProfile?: Maybe<AppleProvisioningProfile>;
};

export type IosAppBuildCredentialsFilter = {
  iosDistributionType?: InputMaybe<IosDistributionType>;
};

export type IosAppBuildCredentialsInput = {
  distributionCertificateId: Scalars['ID']['input'];
  iosDistributionType: IosDistributionType;
  provisioningProfileId: Scalars['ID']['input'];
};

export type IosAppBuildCredentialsMutation = {
  __typename?: 'IosAppBuildCredentialsMutation';
  /** Create a set of build credentials for an iOS app */
  createIosAppBuildCredentials: IosAppBuildCredentials;
  /** Disassociate the build credentials from an iOS app */
  deleteIosAppBuildCredentials: DeleteIosAppBuildCredentialsResult;
  /** Set the distribution certificate to be used for an iOS app */
  setDistributionCertificate: IosAppBuildCredentials;
  /** Set the provisioning profile to be used for an iOS app */
  setProvisioningProfile: IosAppBuildCredentials;
};


export type IosAppBuildCredentialsMutation_CreateIosAppBuildCredentialsArgs = {
  iosAppBuildCredentialsInput: IosAppBuildCredentialsInput;
  iosAppCredentialsId: Scalars['ID']['input'];
};


export type IosAppBuildCredentialsMutation_DeleteIosAppBuildCredentialsArgs = {
  id: Scalars['ID']['input'];
};


export type IosAppBuildCredentialsMutation_SetDistributionCertificateArgs = {
  distributionCertificateId: Scalars['ID']['input'];
  id: Scalars['ID']['input'];
};


export type IosAppBuildCredentialsMutation_SetProvisioningProfileArgs = {
  id: Scalars['ID']['input'];
  provisioningProfileId: Scalars['ID']['input'];
};

export type IosAppCredentials = {
  __typename?: 'IosAppCredentials';
  app: App;
  appStoreConnectApiKeyForBuilds?: Maybe<AppStoreConnectApiKey>;
  appStoreConnectApiKeyForSubmissions?: Maybe<AppStoreConnectApiKey>;
  appleAppIdentifier: AppleAppIdentifier;
  appleTeam?: Maybe<AppleTeam>;
  id: Scalars['ID']['output'];
  /** @deprecated use iosAppBuildCredentialsList instead */
  iosAppBuildCredentialsArray: Array<IosAppBuildCredentials>;
  iosAppBuildCredentialsList: Array<IosAppBuildCredentials>;
  pushKey?: Maybe<ApplePushKey>;
};


export type IosAppCredentials_IosAppBuildCredentialsArrayArgs = {
  filter?: InputMaybe<IosAppBuildCredentialsFilter>;
};


export type IosAppCredentials_IosAppBuildCredentialsListArgs = {
  filter?: InputMaybe<IosAppBuildCredentialsFilter>;
};

export type IosAppCredentialsFilter = {
  appleAppIdentifierId?: InputMaybe<Scalars['String']['input']>;
};

export type IosAppCredentialsInput = {
  appStoreConnectApiKeyForBuildsId?: InputMaybe<Scalars['ID']['input']>;
  appStoreConnectApiKeyForSubmissionsId?: InputMaybe<Scalars['ID']['input']>;
  appleTeamId?: InputMaybe<Scalars['ID']['input']>;
  pushKeyId?: InputMaybe<Scalars['ID']['input']>;
};

export type IosAppCredentialsMutation = {
  __typename?: 'IosAppCredentialsMutation';
  /** Create a set of credentials for an iOS app */
  createIosAppCredentials: IosAppCredentials;
  /** Delete a set of credentials for an iOS app */
  deleteIosAppCredentials: DeleteIosAppCredentialsResult;
  /** Set the App Store Connect Api Key to be used for submitting an iOS app */
  setAppStoreConnectApiKeyForSubmissions: IosAppCredentials;
  /** Set the push key to be used in an iOS app */
  setPushKey: IosAppCredentials;
  /** Update a set of credentials for an iOS app */
  updateIosAppCredentials: IosAppCredentials;
};


export type IosAppCredentialsMutation_CreateIosAppCredentialsArgs = {
  appId: Scalars['ID']['input'];
  appleAppIdentifierId: Scalars['ID']['input'];
  iosAppCredentialsInput: IosAppCredentialsInput;
};


export type IosAppCredentialsMutation_DeleteIosAppCredentialsArgs = {
  id: Scalars['ID']['input'];
};


export type IosAppCredentialsMutation_SetAppStoreConnectApiKeyForSubmissionsArgs = {
  ascApiKeyId: Scalars['ID']['input'];
  id: Scalars['ID']['input'];
};


export type IosAppCredentialsMutation_SetPushKeyArgs = {
  id: Scalars['ID']['input'];
  pushKeyId: Scalars['ID']['input'];
};


export type IosAppCredentialsMutation_UpdateIosAppCredentialsArgs = {
  id: Scalars['ID']['input'];
  iosAppCredentialsInput: IosAppCredentialsInput;
};

/** @deprecated Use developmentClient option instead. */
export enum IosBuildType {
  DevelopmentClient = 'DEVELOPMENT_CLIENT',
  Release = 'RELEASE'
}

export type IosBuilderEnvironmentInput = {
  bun?: InputMaybe<Scalars['String']['input']>;
  bundler?: InputMaybe<Scalars['String']['input']>;
  cocoapods?: InputMaybe<Scalars['String']['input']>;
  corepack?: InputMaybe<Scalars['Boolean']['input']>;
  env?: InputMaybe<Scalars['JSONObject']['input']>;
  expoCli?: InputMaybe<Scalars['String']['input']>;
  fastlane?: InputMaybe<Scalars['String']['input']>;
  image?: InputMaybe<Scalars['String']['input']>;
  node?: InputMaybe<Scalars['String']['input']>;
  pnpm?: InputMaybe<Scalars['String']['input']>;
  yarn?: InputMaybe<Scalars['String']['input']>;
};

export type IosDeviceRunSessionDevice = {
  __typename?: 'IosDeviceRunSessionDevice';
  /** Human-readable device name to show to users (e.g. "iPhone 17 Pro"). */
  displayName: Scalars['String']['output'];
  /** Simulator device name accepted by ios.deviceIdentifier (e.g. "iPhone 17 Pro"). */
  identifier: Scalars['String']['output'];
  /** Whether a session starts this device when it requests no ios.deviceIdentifier. */
  isDefault: Scalars['Boolean']['output'];
};

export type IosDeviceRunSessionProfiles = {
  __typename?: 'IosDeviceRunSessionProfiles';
  devices: Array<IosDeviceRunSessionDevice>;
};

export enum IosDistributionType {
  AdHoc = 'AD_HOC',
  AppStore = 'APP_STORE',
  Development = 'DEVELOPMENT',
  Enterprise = 'ENTERPRISE'
}

export type IosJobDistributionCertificateInput = {
  dataBase64: Scalars['String']['input'];
  password: Scalars['String']['input'];
};

export type IosJobInput = {
  applicationArchivePath?: InputMaybe<Scalars['String']['input']>;
  /** @deprecated */
  artifactPath?: InputMaybe<Scalars['String']['input']>;
  buildArtifactPaths?: InputMaybe<Array<Scalars['String']['input']>>;
  buildConfiguration?: InputMaybe<Scalars['String']['input']>;
  buildProfile?: InputMaybe<Scalars['String']['input']>;
  /** @deprecated */
  buildType?: InputMaybe<IosBuildType>;
  builderEnvironment?: InputMaybe<IosBuilderEnvironmentInput>;
  cache?: InputMaybe<BuildCacheInput>;
  customBuildConfig?: InputMaybe<CustomBuildConfigInput>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  /** @deprecated */
  distribution?: InputMaybe<DistributionType>;
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  experimental?: InputMaybe<Scalars['JSONObject']['input']>;
  loggerLevel?: InputMaybe<WorkerLoggerLevel>;
  mode?: InputMaybe<BuildMode>;
  projectArchive: ProjectArchiveSourceInput;
  projectRootDirectory: Scalars['String']['input'];
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  scheme?: InputMaybe<Scalars['String']['input']>;
  secrets?: InputMaybe<IosJobSecretsInput>;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
  triggeredBy?: InputMaybe<BuildTrigger>;
  type: BuildWorkflow;
  updates?: InputMaybe<BuildUpdatesInput>;
  username?: InputMaybe<Scalars['String']['input']>;
  version?: InputMaybe<IosJobVersionInput>;
};

export type IosJobOverridesInput = {
  applicationArchivePath?: InputMaybe<Scalars['String']['input']>;
  /** @deprecated */
  artifactPath?: InputMaybe<Scalars['String']['input']>;
  buildArtifactPaths?: InputMaybe<Array<Scalars['String']['input']>>;
  buildConfiguration?: InputMaybe<Scalars['String']['input']>;
  buildProfile?: InputMaybe<Scalars['String']['input']>;
  /** @deprecated */
  buildType?: InputMaybe<IosBuildType>;
  builderEnvironment?: InputMaybe<IosBuilderEnvironmentInput>;
  cache?: InputMaybe<BuildCacheInput>;
  customBuildConfig?: InputMaybe<CustomBuildConfigInput>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  /** @deprecated */
  distribution?: InputMaybe<DistributionType>;
  experimental?: InputMaybe<Scalars['JSONObject']['input']>;
  loggerLevel?: InputMaybe<WorkerLoggerLevel>;
  mode?: InputMaybe<BuildMode>;
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  resign?: InputMaybe<BuildResignInput>;
  scheme?: InputMaybe<Scalars['String']['input']>;
  secrets?: InputMaybe<IosJobSecretsInput>;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
  type?: InputMaybe<BuildWorkflow>;
  updates?: InputMaybe<BuildUpdatesInput>;
  username?: InputMaybe<Scalars['String']['input']>;
  version?: InputMaybe<IosJobVersionInput>;
};

export type IosJobSecretsInput = {
  buildCredentials?: InputMaybe<Array<InputMaybe<IosJobTargetCredentialsInput>>>;
};

export type IosJobTargetCredentialsInput = {
  distributionCertificate: IosJobDistributionCertificateInput;
  provisioningProfileBase64: Scalars['String']['input'];
  targetName: Scalars['String']['input'];
};

export type IosJobVersionInput = {
  buildNumber: Scalars['String']['input'];
};

/** @deprecated Use developmentClient option instead. */
export enum IosManagedBuildType {
  DevelopmentClient = 'DEVELOPMENT_CLIENT',
  Release = 'RELEASE'
}

export enum IosSchemeBuildConfiguration {
  Debug = 'DEBUG',
  Release = 'RELEASE'
}

export type IosSubmissionConfig = {
  __typename?: 'IosSubmissionConfig';
  appleIdUsername?: Maybe<Scalars['String']['output']>;
  ascApiKeyId?: Maybe<Scalars['String']['output']>;
  ascAppIdentifier: Scalars['String']['output'];
};

export type IosSubmissionConfigInput = {
  appleAppSpecificPassword?: InputMaybe<Scalars['String']['input']>;
  appleIdUsername?: InputMaybe<Scalars['String']['input']>;
  ascApiKey?: InputMaybe<AscApiKeyInput>;
  ascApiKeyId?: InputMaybe<Scalars['String']['input']>;
  ascAppIdentifier: Scalars['String']['input'];
  changelog?: InputMaybe<Scalars['String']['input']>;
  groups?: InputMaybe<Array<Scalars['String']['input']>>;
  isVerboseFastlaneEnabled?: InputMaybe<Scalars['Boolean']['input']>;
};

/** A role that a build can request for its EXPO_TOKEN. */
export enum JobExpoTokenRole {
  Developer = 'DEVELOPER',
  ReleaseManager = 'RELEASE_MANAGER',
  Runner = 'RUNNER'
}

/** Represents a Turtle Job Run */
export type JobRun = {
  __typename?: 'JobRun';
  agentRun?: Maybe<AgentRun>;
  app: App;
  artifacts: Array<WorkflowArtifact>;
  createdAt: Scalars['DateTime']['output'];
  displayName?: Maybe<Scalars['String']['output']>;
  endedAt?: Maybe<Scalars['DateTime']['output']>;
  enqueuedAt?: Maybe<Scalars['DateTime']['output']>;
  errors: Array<JobRunError>;
  expiresAt: Scalars['DateTime']['output'];
  gitCommitHash?: Maybe<Scalars['String']['output']>;
  gitCommitMessage?: Maybe<Scalars['String']['output']>;
  gitRef?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  initiatingActor?: Maybe<Actor>;
  isWaived: Scalars['Boolean']['output'];
  logFileUrls: Array<Scalars['String']['output']>;
  /** Max run time in seconds for this job run. */
  maxRunTimeSeconds: Scalars['Int']['output'];
  name: Scalars['String']['output'];
  priority: JobRunPriority;
  /** String describing the worker profile used to run this job run. */
  resourceClassDisplayName: Scalars['String']['output'];
  /** The active ssh session for this job run, if any. */
  sshSession?: Maybe<TurtleSshSession>;
  startedAt?: Maybe<Scalars['DateTime']['output']>;
  status: JobRunStatus;
  updateGroups: Array<Array<Update>>;
  workflowJob?: Maybe<WorkflowJob>;
};

export type JobRunError = {
  __typename?: 'JobRunError';
  buildPhase?: Maybe<Scalars['String']['output']>;
  docsUrl?: Maybe<Scalars['String']['output']>;
  errorCode: Scalars['String']['output'];
  message: Scalars['String']['output'];
};

export type JobRunMutation = {
  __typename?: 'JobRunMutation';
  /** Cancel an EAS Job Run */
  cancelJobRun: JobRun;
};


export type JobRunMutation_CancelJobRunArgs = {
  jobRunId: Scalars['ID']['input'];
};

export enum JobRunPriority {
  High = 'HIGH',
  Normal = 'NORMAL'
}

export type JobRunQuery = {
  __typename?: 'JobRunQuery';
  /** Look up EAS Job Run by ID */
  byId: JobRun;
};


export type JobRunQuery_ByIdArgs = {
  jobRunId: Scalars['ID']['input'];
};

export enum JobRunStatus {
  Canceled = 'CANCELED',
  Errored = 'ERRORED',
  Finished = 'FINISHED',
  InProgress = 'IN_PROGRESS',
  InQueue = 'IN_QUEUE',
  New = 'NEW',
  PendingCancel = 'PENDING_CANCEL'
}

export type KeystoreGenerationUrl = {
  __typename?: 'KeystoreGenerationUrl';
  id: Scalars['ID']['output'];
  url: Scalars['String']['output'];
};

export type KeystoreGenerationUrlMutation = {
  __typename?: 'KeystoreGenerationUrlMutation';
  /** Create a Keystore Generation URL */
  createKeystoreGenerationUrl: KeystoreGenerationUrl;
};

export type LatestUpdateOnBranch = {
  __typename?: 'LatestUpdateOnBranch';
  branchId: Scalars['String']['output'];
  update?: Maybe<Update>;
};

export type LeaveAccountResult = {
  __typename?: 'LeaveAccountResult';
  success: Scalars['Boolean']['output'];
};

export type LineChartData = {
  __typename?: 'LineChartData';
  datasets: Array<LineDataset>;
  labels: Array<Scalars['String']['output']>;
};

export type LineDatapoint = {
  __typename?: 'LineDatapoint';
  data: Scalars['Int']['output'];
  id: Scalars['ID']['output'];
  label: Scalars['String']['output'];
};

export type LineDataset = {
  __typename?: 'LineDataset';
  data: Array<Maybe<Scalars['Int']['output']>>;
  id: Scalars['ID']['output'];
  label: Scalars['String']['output'];
};

export type LinkLogRocketOrganizationToExpoAccountInput = {
  accountId: Scalars['ID']['input'];
  client_id: Scalars['String']['input'];
  client_secret: Scalars['String']['input'];
  orgName: Scalars['String']['input'];
  orgSlug: Scalars['String']['input'];
  state: Scalars['String']['input'];
};

export type LinkSentryInstallationToExpoAccountInput = {
  accountId: Scalars['ID']['input'];
  code: Scalars['String']['input'];
  installationId: Scalars['ID']['input'];
  sentryOrgSlug: Scalars['String']['input'];
};

export type LinkSupabaseProjectInput = {
  appId: Scalars['ID']['input'];
  supabaseProjectRef: Scalars['String']['input'];
};

export type LocalBuildArchiveSourceInput = {
  bucketKey: Scalars['String']['input'];
  type: LocalBuildArchiveSourceType;
};

export enum LocalBuildArchiveSourceType {
  Gcs = 'GCS'
}

export type LocalBuildJobInput = {
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  platform: AppPlatform;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
};

export type LogNameTypeMapping = {
  __typename?: 'LogNameTypeMapping';
  publicName: Scalars['String']['output'];
  typeName: EntityTypeName;
};

export type LogRocketOrganization = {
  __typename?: 'LogRocketOrganization';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  orgName: Scalars['String']['output'];
  orgSlug: Scalars['String']['output'];
};

export type LogRocketOrganizationMutation = {
  __typename?: 'LogRocketOrganizationMutation';
  /** Delete a LogRocket organization by ID */
  deleteLogRocketOrganization: DeleteLogRocketOrganizationResult;
  /** Generate a LogRocket linking URL */
  generateLogRocketOrganizationLinkingURL: GenerateLogRocketOrganizationLinkResult;
  /** Generate a LogRocket replay token for an organization */
  generateLogRocketReplayToken: GenerateLogRocketReplayTokenResult;
  /** Link a LogRocket organization to an Expo account */
  linkLogRocketOrganizationToExpoAccount: LogRocketOrganization;
};


export type LogRocketOrganizationMutation_DeleteLogRocketOrganizationArgs = {
  accountId: Scalars['ID']['input'];
};


export type LogRocketOrganizationMutation_GenerateLogRocketOrganizationLinkingUrlArgs = {
  input: GenerateLogRocketOrganizationLinkingUrlInput;
};


export type LogRocketOrganizationMutation_GenerateLogRocketReplayTokenArgs = {
  accountId: Scalars['ID']['input'];
};


export type LogRocketOrganizationMutation_LinkLogRocketOrganizationToExpoAccountArgs = {
  input: LinkLogRocketOrganizationToExpoAccountInput;
};

export type LogRocketProject = {
  __typename?: 'LogRocketProject';
  app: App;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  logRocketOrgId: Scalars['ID']['output'];
  logRocketProjectSlug: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type LogRocketProjectMutation = {
  __typename?: 'LogRocketProjectMutation';
  /** Create a LogRocket project */
  createLogRocketProject: LogRocketProject;
  /** Delete a LogRocket project by ID */
  deleteLogRocketProject: DeleteLogRocketProjectResult;
};


export type LogRocketProjectMutation_CreateLogRocketProjectArgs = {
  appId: Scalars['ID']['input'];
  logRocketProjectSlug: Scalars['String']['input'];
};


export type LogRocketProjectMutation_DeleteLogRocketProjectArgs = {
  logRocketProjectId: Scalars['ID']['input'];
};

export type LogsTimespan = {
  end: Scalars['DateTime']['input'];
  start?: InputMaybe<Scalars['DateTime']['input']>;
};

export type MeMutation = {
  __typename?: 'MeMutation';
  /** Add an additional second factor device */
  addSecondFactorDevice: SecondFactorDeviceConfigurationResult;
  /** Certify an initiated second factor authentication method for the current user */
  certifySecondFactorDevice: SecondFactorBooleanResult;
  /** Create a new Account and grant this User the owner Role */
  createAccount: Account;
  /** Delete a second factor device */
  deleteSecondFactorDevice: SecondFactorBooleanResult;
  /** Delete a Snack that the current user owns */
  deleteSnack: Snack;
  /** Disable all second factor authentication for the current user */
  disableSecondFactorAuthentication: SecondFactorBooleanResult;
  /** Initiate setup of two-factor authentication for the current user */
  initiateSecondFactorAuthentication: SecondFactorInitiationResult;
  /** Leave an Account (revoke own permissions on Account) */
  leaveAccount: LeaveAccountResult;
  /** Purge unfinished two-factor authentication setup for the current user if not fully-set-up */
  purgeUnfinishedSecondFactorAuthentication: SecondFactorBooleanResult;
  /** Regenerate backup codes for the current user */
  regenerateSecondFactorBackupCodes: SecondFactorRegenerateBackupCodesResult;
  /** Schedule deletion for Account created via createAccount */
  scheduleAccountDeletion: BackgroundJobReceipt;
  /** Schedule deletion of the current regular user */
  scheduleCurrentUserDeletion: BackgroundJobReceipt;
  /** Schedule deletion of a SSO user. Actor must be an owner on the SSO user's SSO account. */
  scheduleSSOUserDeletionAsSSOAccountOwner: BackgroundJobReceipt;
  /** Set the user's primary second factor device */
  setPrimarySecondFactorDevice: SecondFactorBooleanResult;
  /** Transfer project to a different Account */
  transferApp: App;
  /** Update an App that the current user owns */
  updateApp: App;
  /** Update the current regular user's data */
  updateProfile: User;
  /** Update the current SSO user's data */
  updateSSOProfile: SsoUser;
};


export type MeMutation_AddSecondFactorDeviceArgs = {
  deviceConfiguration: SecondFactorDeviceConfiguration;
  otp?: InputMaybe<Scalars['String']['input']>;
};


export type MeMutation_CertifySecondFactorDeviceArgs = {
  otp: Scalars['String']['input'];
};


export type MeMutation_CreateAccountArgs = {
  accountData: AccountDataInput;
};


export type MeMutation_DeleteSecondFactorDeviceArgs = {
  otp?: InputMaybe<Scalars['String']['input']>;
  userSecondFactorDeviceId: Scalars['ID']['input'];
};


export type MeMutation_DeleteSnackArgs = {
  snackId: Scalars['ID']['input'];
};


export type MeMutation_DisableSecondFactorAuthenticationArgs = {
  otp?: InputMaybe<Scalars['String']['input']>;
};


export type MeMutation_InitiateSecondFactorAuthenticationArgs = {
  deviceConfigurations: Array<SecondFactorDeviceConfiguration>;
};


export type MeMutation_LeaveAccountArgs = {
  accountId: Scalars['ID']['input'];
};


export type MeMutation_RegenerateSecondFactorBackupCodesArgs = {
  otp?: InputMaybe<Scalars['String']['input']>;
};


export type MeMutation_ScheduleAccountDeletionArgs = {
  accountId: Scalars['ID']['input'];
};


export type MeMutation_ScheduleSsoUserDeletionAsSsoAccountOwnerArgs = {
  ssoUserId: Scalars['ID']['input'];
};


export type MeMutation_SetPrimarySecondFactorDeviceArgs = {
  userSecondFactorDeviceId: Scalars['ID']['input'];
};


export type MeMutation_TransferAppArgs = {
  appId: Scalars['ID']['input'];
  destinationAccountId: Scalars['ID']['input'];
};


export type MeMutation_UpdateAppArgs = {
  appData: AppDataInput;
};


export type MeMutation_UpdateProfileArgs = {
  userData: UserDataInput;
};


export type MeMutation_UpdateSsoProfileArgs = {
  userData: SsoUserDataInput;
};

export type MeteredBillingStatus = {
  __typename?: 'MeteredBillingStatus';
  EAS_BUILD: Scalars['Boolean']['output'];
  EAS_UPDATE: Scalars['Boolean']['output'];
};

export type Notification = {
  __typename?: 'Notification';
  accountName: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  event: NotificationEvent;
  id: Scalars['ID']['output'];
  isRead: Scalars['Boolean']['output'];
  metadata?: Maybe<NotificationMetadata>;
  type: NotificationType;
  updatedAt: Scalars['DateTime']['output'];
  websiteMessage: Scalars['String']['output'];
};

export enum NotificationEvent {
  BuildComplete = 'BUILD_COMPLETE',
  BuildErrored = 'BUILD_ERRORED',
  BuildLimitThresholdExceeded = 'BUILD_LIMIT_THRESHOLD_EXCEEDED',
  BuildPlanCreditThresholdExceeded = 'BUILD_PLAN_CREDIT_THRESHOLD_EXCEEDED',
  MyWorkflowRunComplete = 'MY_WORKFLOW_RUN_COMPLETE',
  MyWorkflowRunErrored = 'MY_WORKFLOW_RUN_ERRORED',
  SubmissionComplete = 'SUBMISSION_COMPLETE',
  SubmissionErrored = 'SUBMISSION_ERRORED',
  Test = 'TEST'
}

export type NotificationMetadata = BuildLimitThresholdExceededMetadata | BuildPlanCreditThresholdExceededMetadata | TestNotificationMetadata;

/** Base interface for notification preferences */
export type NotificationPreference = {
  enabled: Scalars['Boolean']['output'];
  event: NotificationEvent;
  type: NotificationType;
};

/** Union type representing either account-level or app-level notification preferences */
export type NotificationPreferenceItem = AccountNotificationPreference | AppNotificationPreference;

export type NotificationPreferenceMutation = {
  __typename?: 'NotificationPreferenceMutation';
  setAccountNotificationPreference: NotificationPreferenceItem;
  setAppNotificationPreference: NotificationPreferenceItem;
};


export type NotificationPreferenceMutation_SetAccountNotificationPreferenceArgs = {
  input: AccountNotificationPreferenceInput;
};


export type NotificationPreferenceMutation_SetAppNotificationPreferenceArgs = {
  input: AppNotificationPreferenceInput;
};

export type NotificationThresholdExceeded = {
  __typename?: 'NotificationThresholdExceeded';
  count: Scalars['Int']['output'];
  limit: Scalars['Int']['output'];
  threshold: Scalars['Int']['output'];
  type: BuildLimitThresholdExceededMetadataType;
};

export enum NotificationType {
  Email = 'EMAIL',
  ExpoServicesAppPush = 'EXPO_SERVICES_APP_PUSH',
  Web = 'WEB'
}

export type NotificationsSentOverTimeData = {
  __typename?: 'NotificationsSentOverTimeData';
  data: LineChartData;
};

export type OAuthIdentity = {
  __typename?: 'OAuthIdentity';
  email: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  login?: Maybe<Scalars['String']['output']>;
  provider: OAuthProvider;
};

export enum OAuthProvider {
  Apple = 'apple',
  Github = 'github',
  Google = 'google'
}

export type ObserveDebugSymbolsMutation = {
  __typename?: 'ObserveDebugSymbolsMutation';
  deleteObserveDebugSymbolsUpload: DeleteObserveDebugSymbolsUploadResult;
  /**
   * Register a zip of dSYM files or an R8 mapping file that was uploaded through an
   * OBSERVE_DEBUG_SYMBOLS upload session.
   */
  registerObserveDebugSymbolsUpload: AppDebugSymbolsUpload;
};


export type ObserveDebugSymbolsMutation_DeleteObserveDebugSymbolsUploadArgs = {
  appId: Scalars['ID']['input'];
  uploadId: Scalars['ID']['input'];
};


export type ObserveDebugSymbolsMutation_RegisterObserveDebugSymbolsUploadArgs = {
  appId: Scalars['ID']['input'];
  input: RegisterObserveDebugSymbolsUploadInput;
};

export type ObserveFeedbackMutation = {
  __typename?: 'ObserveFeedbackMutation';
  /**
   * Set the status of a feedback report. REVIEWED and DONE record the caller, the time and the
   * notes for that status. DONE keeps what REVIEWED recorded. REVIEWED removes what DONE recorded,
   * so the record always agrees with the status. REVIEWED without notes on a DONE report also keeps
   * the caller and the time that REVIEWED recorded before. NEW removes everything that was recorded
   * for the report. A call without notes keeps the notes that the status already has.
   */
  setReportStatus: AppObserveFeedbackReport;
};


export type ObserveFeedbackMutation_SetReportStatusArgs = {
  appId: Scalars['ID']['input'];
  notes?: InputMaybe<Scalars['String']['input']>;
  reportId: Scalars['ID']['input'];
  status: AppObserveFeedbackReportStatus;
};

export type ObserveStoreReviewsMutation = {
  __typename?: 'ObserveStoreReviewsMutation';
  /**
   * Show the written App Store reviews of an app in the project's EAS Observe. Checks that the key
   * can read the app's reviews before it saves. A project can connect one App Store app.
   */
  createAppStoreReviewSource: AppObserveStoreReviewSource;
  /**
   * Remove the developer's reply from a review. The store can show the reply for some time after
   * it accepts the request. Succeeds when the review has no reply. Needs permission to use the
   * account's credentials.
   */
  deleteStoreReviewReply: DeleteStoreReviewReplyResult;
  /**
   * Stop showing the reviews of a store app in the project's EAS Observe. Sends no request to the
   * store, and works with any plan.
   */
  deleteStoreReviewSource: DeleteStoreReviewSourceResult;
  /**
   * Send the developer's reply to a review, or replace the reply that the review has. The reply is
   * public in the store after the store publishes it. Needs permission to use the account's
   * credentials. The reply can have at most AppObserveStoreReviewSource.maxReplyLength characters.
   */
  setStoreReviewReply: AppObserveStoreReviewReply;
};


export type ObserveStoreReviewsMutation_CreateAppStoreReviewSourceArgs = {
  input: CreateAppStoreReviewSourceInput;
};


export type ObserveStoreReviewsMutation_DeleteStoreReviewReplyArgs = {
  storeReviewId: Scalars['ID']['input'];
  storeReviewSourceId: Scalars['ID']['input'];
};


export type ObserveStoreReviewsMutation_DeleteStoreReviewSourceArgs = {
  storeReviewSourceId: Scalars['ID']['input'];
};


export type ObserveStoreReviewsMutation_SetStoreReviewReplyArgs = {
  body: Scalars['String']['input'];
  storeReviewId: Scalars['ID']['input'];
  storeReviewSourceId: Scalars['ID']['input'];
};

export type Offer = {
  __typename?: 'Offer';
  features?: Maybe<Array<Maybe<Feature>>>;
  id: Scalars['ID']['output'];
  prerequisite?: Maybe<OfferPrerequisite>;
  price: Scalars['Int']['output'];
  quantity?: Maybe<Scalars['Int']['output']>;
  stripeId: Scalars['ID']['output'];
  trialLength?: Maybe<Scalars['Int']['output']>;
  type: OfferType;
};

export type OfferPrerequisite = {
  __typename?: 'OfferPrerequisite';
  stripeIds: Array<Scalars['String']['output']>;
  type: Scalars['String']['output'];
};

export enum OfferType {
  /** Addon, or supplementary subscription */
  Addon = 'ADDON',
  /** Advanced Purchase of Paid Resource */
  Prepaid = 'PREPAID',
  /** Term subscription */
  Subscription = 'SUBSCRIPTION'
}

export enum OnboardingDeviceType {
  Device = 'DEVICE',
  Simulator = 'SIMULATOR'
}

export enum OnboardingEnvironment {
  DevBuild = 'DEV_BUILD',
  ExpoGo = 'EXPO_GO'
}

export enum Order {
  Asc = 'ASC',
  Desc = 'DESC'
}

export type PageInfo = {
  __typename?: 'PageInfo';
  endCursor?: Maybe<Scalars['String']['output']>;
  hasNextPage: Scalars['Boolean']['output'];
  hasPreviousPage: Scalars['Boolean']['output'];
  startCursor?: Maybe<Scalars['String']['output']>;
};

export type PartialManifest = {
  assets: Array<InputMaybe<PartialManifestAsset>>;
  extra?: InputMaybe<Scalars['JSONObject']['input']>;
  launchAsset: PartialManifestAsset;
};

export type PartialManifestAsset = {
  bundleKey: Scalars['String']['input'];
  contentType: Scalars['String']['input'];
  fileExtension?: InputMaybe<Scalars['String']['input']>;
  fileSHA256: Scalars['String']['input'];
  storageKey: Scalars['String']['input'];
};

/** Represents a partner-provisioned actor. */
export type PartnerActor = Actor & {
  __typename?: 'PartnerActor';
  /** Access Tokens belonging to this actor */
  accessTokens: Array<AccessToken>;
  /** Associated accounts */
  accounts: Array<Account>;
  created: Scalars['DateTime']['output'];
  /**
   * Lifetime of the credential that authenticated this request.
   * Only resolves for the viewer.
   */
  credentialLifetime: CredentialLifetime;
  displayName: Scalars['String']['output'];
  email: Scalars['String']['output'];
  /** Experiments associated with this actor */
  experiments: Array<ActorExperiment>;
  /**
   * Server feature gate values for this actor, optionally filtering by desired gates.
   * Only resolves for the viewer.
   */
  featureGates: Scalars['JSONObject']['output'];
  firstName?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  isExpoAdmin: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  /** Primary account */
  primaryAccount: Account;
  username: Scalars['String']['output'];
};


/** Represents a partner-provisioned actor. */
export type PartnerActor_FeatureGatesArgs = {
  filter?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type PendingSentryInstallation = {
  __typename?: 'PendingSentryInstallation';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  installationId: Scalars['String']['output'];
  orgSlug: Scalars['String']['output'];
};

export enum Permission {
  Admin = 'ADMIN',
  Own = 'OWN',
  Publish = 'PUBLISH',
  PublishProtected = 'PUBLISH_PROTECTED',
  Run = 'RUN',
  View = 'VIEW'
}

export type PinnedDashboardView = {
  __typename?: 'PinnedDashboardView';
  account: Account;
  view: DashboardViewPin;
};

export type PlanEnablement = Concurrencies | EasTotalPlanEnablement;

/** A one-time, signed-in PostHog link. Expires in 10 minutes and opens once. */
export type PostHogDeepLink = {
  __typename?: 'PostHogDeepLink';
  expiresAt: Scalars['DateTime']['output'];
  url: Scalars['String']['output'];
};

/** Which EAS surface a deep link was opened from; PostHog records it as an analytics label. */
export enum PostHogDeepLinkPurpose {
  Dashboard = 'DASHBOARD',
  Observability = 'OBSERVABILITY',
  Project = 'PROJECT'
}

export type PostHogIntegrationQuery = {
  __typename?: 'PostHogIntegrationQuery';
  clientIdentifier: Scalars['String']['output'];
};

export type PostHogOrganizationConnection = {
  __typename?: 'PostHogOrganizationConnection';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  posthogOrganizationIdentifier: Scalars['String']['output'];
  posthogOrganizationName: Scalars['String']['output'];
  posthogProjects: Array<PostHogProject>;
  posthogRegion: PostHogRegion;
  updatedAt: Scalars['DateTime']['output'];
};

export type PostHogOrganizationConnectionMutation = {
  __typename?: 'PostHogOrganizationConnectionMutation';
  /**
   * Completes an existing-user connection from the browser callback: exchanges the
   * authorization code with the stored PKCE verifier and persists the connection.
   */
  completePostHogConnection: PostHogOrganizationConnection;
  createPostHogAccountRequest: PostHogOrganizationConnection;
  /**
   * Mints a one-time, signed-in PostHog link. The URL expires in 10 minutes and can be
   * opened once, so request it at click time rather than pre-rendering it.
   */
  createPostHogDeepLink: PostHogDeepLink;
  /** Removes the Expo-side connection only; the PostHog organization is preserved. */
  deletePostHogOrganizationConnection: Scalars['ID']['output'];
  /**
   * Starts a PostHog connection. Returns the connection directly for a new PostHog
   * user, or a pending browser-auth handoff for an existing PostHog user.
   */
  startPostHogConnection: StartPostHogConnectionResult;
};


export type PostHogOrganizationConnectionMutation_CompletePostHogConnectionArgs = {
  input: CompletePostHogConnectionInput;
};


export type PostHogOrganizationConnectionMutation_CreatePostHogAccountRequestArgs = {
  input: CreatePostHogAccountRequestInput;
};


export type PostHogOrganizationConnectionMutation_CreatePostHogDeepLinkArgs = {
  input: CreatePostHogDeepLinkInput;
};


export type PostHogOrganizationConnectionMutation_DeletePostHogOrganizationConnectionArgs = {
  id: Scalars['ID']['input'];
};


export type PostHogOrganizationConnectionMutation_StartPostHogConnectionArgs = {
  input: CreatePostHogAccountRequestInput;
};

/**
 * Returned when the account's email already belongs to a PostHog account. The user
 * must approve the connection in their browser at `url`; the CLI then polls for
 * completion with `state`.
 */
export type PostHogPendingConnection = {
  __typename?: 'PostHogPendingConnection';
  state: Scalars['ID']['output'];
  url: Scalars['String']['output'];
};

export type PostHogProject = {
  __typename?: 'PostHogProject';
  app: App;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  posthogHost: Scalars['String']['output'];
  posthogOrganizationConnection: PostHogOrganizationConnection;
  posthogProjectIdentifier: Scalars['String']['output'];
  posthogProjectName: Scalars['String']['output'];
  posthogProjectToken: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type PostHogProjectMutation = {
  __typename?: 'PostHogProjectMutation';
  /** Removes the Expo-side project link only; the PostHog project is preserved. */
  deletePostHogProject: Scalars['ID']['output'];
  /** Provisions a PostHog project for the app; the project name is derived from the app. */
  setupPostHogProject: PostHogProject;
};


export type PostHogProjectMutation_DeletePostHogProjectArgs = {
  id: Scalars['ID']['input'];
};


export type PostHogProjectMutation_SetupPostHogProjectArgs = {
  input: SetupPostHogProjectInput;
};

export enum PostHogRegion {
  Eu = 'EU',
  Us = 'US'
}

export type Project = {
  /** @deprecated Classic updates have been deprecated. */
  description: Scalars['String']['output'];
  fullName: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  /** @deprecated Classic updates have been deprecated. */
  published: Scalars['Boolean']['output'];
  slug: Scalars['String']['output'];
  /** @deprecated Classic updates have been deprecated. */
  updated: Scalars['DateTime']['output'];
  /** @deprecated Use ownerAccount.name instead */
  username: Scalars['String']['output'];
};

export type ProjectArchiveSourceInput = {
  bucketKey?: InputMaybe<Scalars['String']['input']>;
  gitRef?: InputMaybe<Scalars['String']['input']>;
  metadataLocation?: InputMaybe<Scalars['String']['input']>;
  type: ProjectArchiveSourceType;
  url?: InputMaybe<Scalars['String']['input']>;
};

export enum ProjectArchiveSourceType {
  Gcs = 'GCS',
  Git = 'GIT',
  None = 'NONE',
  Url = 'URL'
}

export type ProjectMetadataFileInput = {
  bucketKey: Scalars['String']['input'];
  type: ProjectArchiveSourceType;
};

export type ProjectPublicData = {
  __typename?: 'ProjectPublicData';
  fullName: Scalars['String']['output'];
  id: Scalars['ID']['output'];
};

export type ProvisionAdditionalSupabaseProjectInput = {
  appId: Scalars['ID']['input'];
  /** Suffix appended to the app name for the new Supabase project (e.g. preview). */
  projectNameSuffix: Scalars['String']['input'];
  /** A Supabase region code (e.g. us-east-1) or smart-group (americas, emea, apac). */
  region: Scalars['String']['input'];
};

export type ProvisionSupabaseProjectInput = {
  appId: Scalars['ID']['input'];
  /** A Supabase region code (e.g. us-east-1) or smart-group (americas, emea, apac). */
  region: Scalars['String']['input'];
};

export type PublicArtifacts = {
  __typename?: 'PublicArtifacts';
  applicationArchiveUrl?: Maybe<Scalars['String']['output']>;
  buildUrl?: Maybe<Scalars['String']['output']>;
};

export type PublishUpdateGroupInput = {
  assetHostOverride?: InputMaybe<Scalars['String']['input']>;
  assetMapGroup?: InputMaybe<AssetMapGroup>;
  awaitingCodeSigningInfo?: InputMaybe<Scalars['Boolean']['input']>;
  branchId: Scalars['String']['input'];
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  excludedAssets?: InputMaybe<Array<PartialManifestAsset>>;
  fingerprintInfoGroup?: InputMaybe<FingerprintInfoGroup>;
  gitCommitHash?: InputMaybe<Scalars['String']['input']>;
  isGitWorkingTreeDirty?: InputMaybe<Scalars['Boolean']['input']>;
  manifestHostOverride?: InputMaybe<Scalars['String']['input']>;
  message?: InputMaybe<Scalars['String']['input']>;
  previousRolloutUpdateToClobberIdGroup?: InputMaybe<UpdateIdGroup>;
  rollBackToEmbeddedInfoGroup?: InputMaybe<UpdateRollBackToEmbeddedGroup>;
  rolloutInfoGroup?: InputMaybe<UpdateRolloutInfoGroup>;
  runtimeVersion: Scalars['String']['input'];
  sourceMapGroup?: InputMaybe<SourceMapGroup>;
  turtleJobRunId?: InputMaybe<Scalars['String']['input']>;
  updateInfoGroup?: InputMaybe<UpdateInfoGroup>;
};

export type RealtimeLogsCentrifugoConnectionToken = {
  __typename?: 'RealtimeLogsCentrifugoConnectionToken';
  token: Scalars['String']['output'];
};

export type RealtimeLogsCentrifugoSubscriptionToken = {
  __typename?: 'RealtimeLogsCentrifugoSubscriptionToken';
  channel: Scalars['String']['output'];
  token: Scalars['String']['output'];
};

export type RealtimeLogsMutation = {
  __typename?: 'RealtimeLogsMutation';
  /** Generate a token for connecting to EAS Logs Centrifugo */
  generateCentrifugoConnectionToken: RealtimeLogsCentrifugoConnectionToken;
  /** Generate a token for subscribing to an EAS Logs channel */
  generateCentrifugoSubscriptionToken: RealtimeLogsCentrifugoSubscriptionToken;
};


export type RealtimeLogsMutation_GenerateCentrifugoSubscriptionTokenArgs = {
  target: RealtimeLogsTargetInput;
  thread?: InputMaybe<Scalars['String']['input']>;
};

export type RealtimeLogsTargetInput = {
  id: Scalars['ID']['input'];
  type: RealtimeLogsTargetType;
};

export enum RealtimeLogsTargetType {
  Build = 'BUILD',
  JobRun = 'JOB_RUN'
}

export type RegisterObserveDebugSymbolsUploadInput = {
  /** Key returned by an OBSERVE_DEBUG_SYMBOLS upload session. */
  bucketKey: Scalars['String']['input'];
  filename: Scalars['String']['input'];
};

export type RemoteAppStoreConnectApp = {
  __typename?: 'RemoteAppStoreConnectApp';
  appStoreIconUrl?: Maybe<Scalars['String']['output']>;
  ascAppIdentifier: Scalars['String']['output'];
  bundleIdentifier: Scalars['String']['output'];
  name?: Maybe<Scalars['String']['output']>;
};

export enum RequestMethod {
  Delete = 'DELETE',
  Get = 'GET',
  Head = 'HEAD',
  Options = 'OPTIONS',
  Patch = 'PATCH',
  Post = 'POST',
  Put = 'PUT'
}

export type RequestsFilters = {
  cacheStatus?: InputMaybe<Array<ResponseCacheStatus>>;
  continent?: InputMaybe<Array<ContinentCode>>;
  country?: InputMaybe<Array<Scalars['String']['input']>>;
  hasCustomDomainOrigin?: InputMaybe<Scalars['Boolean']['input']>;
  isAsset?: InputMaybe<Scalars['Boolean']['input']>;
  isCrash?: InputMaybe<Scalars['Boolean']['input']>;
  isLimitExceeded?: InputMaybe<Scalars['Boolean']['input']>;
  isVerifiedBot?: InputMaybe<Scalars['Boolean']['input']>;
  method?: InputMaybe<Array<RequestMethod>>;
  os?: InputMaybe<Array<UserAgentOs>>;
  pathname?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<Array<UserAgentPlatform>>;
  requestId?: InputMaybe<Array<Scalars['WorkerDeploymentRequestID']['input']>>;
  responseType?: InputMaybe<Array<ResponseType>>;
  status?: InputMaybe<Array<Scalars['Int']['input']>>;
  statusType?: InputMaybe<Array<ResponseStatusType>>;
};

export type RequestsOrderBy = {
  direction?: InputMaybe<RequestsOrderByDirection>;
  field: RequestsOrderByField;
};

export enum RequestsOrderByDirection {
  Asc = 'ASC',
  Desc = 'DESC'
}

export enum RequestsOrderByField {
  AssetsSum = 'ASSETS_SUM',
  CacheHitRatio = 'CACHE_HIT_RATIO',
  CachePassRatio = 'CACHE_PASS_RATIO',
  CrashesSum = 'CRASHES_SUM',
  Duration = 'DURATION',
  RequestsSum = 'REQUESTS_SUM'
}

export type RescindUserInvitationResult = {
  __typename?: 'RescindUserInvitationResult';
  id: Scalars['ID']['output'];
};

export enum ResourceClassExperiment {
  C3D = 'C3D',
  N2 = 'N2'
}

export enum ResponseCacheStatus {
  Hit = 'HIT',
  Miss = 'MISS',
  Pass = 'PASS'
}

export enum ResponseStatusType {
  ClientError = 'CLIENT_ERROR',
  None = 'NONE',
  Redirect = 'REDIRECT',
  ServerError = 'SERVER_ERROR',
  Successful = 'SUCCESSFUL'
}

export enum ResponseType {
  Asset = 'ASSET',
  Crash = 'CRASH',
  Rejected = 'REJECTED',
  Route = 'ROUTE'
}

export type RevokeCurrentAccessTokenResult = {
  __typename?: 'RevokeCurrentAccessTokenResult';
  id: Scalars['ID']['output'];
};

/** Represents a robot (not human) actor. */
export type Robot = Actor & {
  __typename?: 'Robot';
  /** Access Tokens belonging to this actor */
  accessTokens: Array<AccessToken>;
  /** Associated accounts */
  accounts: Array<Account>;
  created: Scalars['DateTime']['output'];
  /**
   * Lifetime of the credential that authenticated this request.
   * Only resolves for the viewer.
   */
  credentialLifetime: CredentialLifetime;
  displayName: Scalars['String']['output'];
  /** Experiments associated with this actor */
  experiments: Array<ActorExperiment>;
  /**
   * Server feature gate values for this actor, optionally filtering by desired gates.
   * Only resolves for the viewer.
   */
  featureGates: Scalars['JSONObject']['output'];
  firstName?: Maybe<Scalars['String']['output']>;
  /** GitHub App Installations that manage this actor */
  githubAppInstallations: Array<GitHubAppInstallation>;
  id: Scalars['ID']['output'];
  isExpoAdmin: Scalars['Boolean']['output'];
  isManagedByGitHubApp: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
};


/** Represents a robot (not human) actor. */
export type Robot_FeatureGatesArgs = {
  filter?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type RobotDataInput = {
  name?: InputMaybe<Scalars['String']['input']>;
};

export type RobotMutation = {
  __typename?: 'RobotMutation';
  /** Create a Robot and grant it Permissions on an Account */
  createRobotForAccount: Robot;
  /** Schedule deletion of a Robot */
  scheduleRobotDeletion: BackgroundJobReceipt;
  /** Update a Robot */
  updateRobot: Robot;
};


export type RobotMutation_CreateRobotForAccountArgs = {
  accountID: Scalars['String']['input'];
  permissions: Array<InputMaybe<Permission>>;
  robotData?: InputMaybe<RobotDataInput>;
};


export type RobotMutation_ScheduleRobotDeletionArgs = {
  id: Scalars['ID']['input'];
};


export type RobotMutation_UpdateRobotArgs = {
  id: Scalars['String']['input'];
  robotData: RobotDataInput;
};

export enum Role {
  Admin = 'ADMIN',
  Custom = 'CUSTOM',
  Developer = 'DEVELOPER',
  /** @deprecated No longer supported */
  HasAdmin = 'HAS_ADMIN',
  /** @deprecated No longer supported */
  NotAdmin = 'NOT_ADMIN',
  Owner = 'OWNER',
  ReleaseManager = 'RELEASE_MANAGER',
  Runner = 'RUNNER',
  ViewOnly = 'VIEW_ONLY'
}

export type RootMutation = {
  __typename?: 'RootMutation';
  /**
   * This is a placeholder field
   * @deprecated Not used.
   */
  _doNotUse?: Maybe<Scalars['String']['output']>;
  /** Mutations that create, read, update, and delete AccessTokens for Actors */
  accessToken: AccessTokenMutation;
  /** Mutations that modify an Account */
  account: AccountMutation;
  /** Mutations that create, update, and delete an AccountSSOConfiguration */
  accountSSOConfiguration: AccountSsoConfigurationMutation;
  /** Mutations for Actor experiments */
  actorExperiment: ActorExperimentMutation;
  agentProviderConnection: AgentProviderConnectionMutation;
  /** Mutations that modify the build credentials for an Android app */
  androidAppBuildCredentials: AndroidAppBuildCredentialsMutation;
  /** Mutations that modify the credentials for an Android app */
  androidAppCredentials: AndroidAppCredentialsMutation;
  /** Mutations that modify an FCM V0/Legacy credential */
  androidFcm: AndroidFcmMutation;
  /** Mutations that modify a Keystore */
  androidKeystore: AndroidKeystoreMutation;
  /** Mutations that modify an App */
  app?: Maybe<AppMutation>;
  /** Mutations that modify an App Store Connect Api Key */
  appStoreConnectApiKey: AppStoreConnectApiKeyMutation;
  /** Mutations for App Store Connect apps. */
  appStoreConnectApp: AppStoreConnectAppMutation;
  /** Mutations that modify an AppVersion */
  appVersion: AppVersionMutation;
  /** Mutations that modify an Identifier for an iOS App */
  appleAppIdentifier: AppleAppIdentifierMutation;
  /** Mutations that modify an Apple Device */
  appleDevice: AppleDeviceMutation;
  /** Mutations that modify an Apple Device registration request */
  appleDeviceRegistrationRequest: AppleDeviceRegistrationRequestMutation;
  /** Mutations that modify a Distribution Certificate */
  appleDistributionCertificate: AppleDistributionCertificateMutation;
  /** Mutations that modify a Provisioning Profile */
  appleProvisioningProfile: AppleProvisioningProfileMutation;
  /** Mutations that modify an Apple Push Notification key */
  applePushKey: ApplePushKeyMutation;
  /** Mutations that modify an Apple Team */
  appleTeam: AppleTeamMutation;
  asset: AssetMutation;
  auditLog: AuditLogMutation;
  /** Mutations that modify an EAS Build */
  build: BuildMutation;
  /** Mutations that create, update, and delete Build Annotations */
  buildAnnotation: BuildAnnotationMutation;
  convexProject: ConvexProjectMutation;
  convexTeamConnection: ConvexTeamConnectionMutation;
  customDomain: CustomDomainMutation;
  deployments: DeploymentsMutation;
  /** Mutations that assign or modify DevDomainNames for apps */
  devDomainName: AppDevDomainNameMutation;
  /** Mutations that create, stop, update, and delete device run sessions */
  deviceRunSession: DeviceRunSessionMutation;
  /** Mutations for Discord users */
  discordUser: DiscordUserMutation;
  /** Mutations that register embedded update bundles for bundle diffing. */
  embeddedUpdate: EmbeddedUpdateMutation;
  embeddedUpdateAsset: EmbeddedUpdateAssetMutation;
  /** Mutations that create and delete EnvironmentSecrets */
  environmentSecret: EnvironmentSecretMutation;
  /** Mutations that create and delete EnvironmentVariables */
  environmentVariable: EnvironmentVariableMutation;
  /** Mutations for the exit-interview chat shown when a user cancels their plan. */
  exitInterview: ExitInterviewMutation;
  expoServicesAppNotificationRegistration: ExpoServicesAppNotificationRegistrationMutation;
  /** Mutations that modify App fingerprints */
  fingerprint: FingerprintMutation;
  /** Mutations that utilize services facilitated by the GitHub App */
  githubApp: GitHubAppMutation;
  /** Mutations for GitHub App installations */
  githubAppInstallation: GitHubAppInstallationMutation;
  githubAppRegistration: GitHubAppRegistrationMutation;
  /** Mutations for GitHub build triggers */
  githubBuildTrigger: GitHubBuildTriggerMutation;
  githubJobRunTrigger: GitHubJobRunTriggerMutation;
  /** Mutations for GitHub repositories */
  githubRepository: GitHubRepositoryMutation;
  /** Mutations for GitHub repository settings */
  githubRepositorySettings: GitHubRepositorySettingsMutation;
  /** Mutations for GitHub users */
  githubUser: GitHubUserMutation;
  /** Mutations that modify a Google Service Account Key */
  googleServiceAccountKey: GoogleServiceAccountKeyMutation;
  /** Mutations that modify the build credentials for an iOS app */
  iosAppBuildCredentials: IosAppBuildCredentialsMutation;
  /** Mutations that modify the credentials for an iOS app */
  iosAppCredentials: IosAppCredentialsMutation;
  /** Mutations that modify an EAS Build */
  jobRun: JobRunMutation;
  keystoreGenerationUrl: KeystoreGenerationUrlMutation;
  /** Mutations for LogRocket organizations */
  logRocketOrganization: LogRocketOrganizationMutation;
  /** Mutations for LogRocket projects */
  logRocketProject: LogRocketProjectMutation;
  /** Mutations that modify the currently authenticated User */
  me: MeMutation;
  /** Notification preference management */
  notificationPreference: NotificationPreferenceMutation;
  /** Mutations that manage the debug symbols EAS Observe uses to symbolicate native stack traces. */
  observeDebugSymbols: ObserveDebugSymbolsMutation;
  /** Mutations that manage the feedback reports of EAS Observe. */
  observeFeedback: ObserveFeedbackMutation;
  /** Mutations for the store reviews that a project shows in EAS Observe. */
  observeStoreReviews: ObserveStoreReviewsMutation;
  posthogOrganizationConnection: PostHogOrganizationConnectionMutation;
  posthogProject: PostHogProjectMutation;
  realtimeLogs: RealtimeLogsMutation;
  /** Mutations that create, update, and delete Robots */
  robot: RobotMutation;
  sandbox: SandboxMutation;
  /** Mutations for Sentry installations */
  sentryInstallation: SentryInstallationMutation;
  /** Mutations for Sentry projects */
  sentryProject: SentryProjectMutation;
  snapbackDeployments: SnapbackDeploymentsMutation;
  /** Mutations that modify an EAS Submit submission */
  submission: SubmissionMutation;
  supabaseConnection: SupabaseConnectionMutation;
  supabaseProject: SupabaseProjectMutation;
  tunnels: TunnelsMutation;
  turtleBrownfieldArtifacts: TurtleBrownfieldArtifactMutation;
  turtleSshSession: TurtleSshSessionMutation;
  update: UpdateMutation;
  updateBranch: UpdateBranchMutation;
  updateChannel: UpdateChannelMutation;
  uploadSession: UploadSession;
  usageBudget: UsageBudgetMutation;
  /** Mutations that create, update, and delete pinned apps */
  userAppPins: UserAppPinMutation;
  userAuditLog: UserAuditLogMutation;
  /** Mutations that create, update, and delete pinned dashboard views */
  userDashboardViewPins: UserDashboardViewPinMutation;
  /** Mutations that create, delete, and accept UserInvitations */
  userInvitation: UserInvitationMutation;
  /** Mutation interface for user preferences */
  userPreference: UserPreferenceMutation;
  /** Mutations for Vexo account connections */
  vexoAccountConnection: VexoAccountConnectionMutation;
  /** Mutations for Vexo apps */
  vexoApp: VexoAppMutation;
  /** Mutations that create, delete, update Webhooks */
  webhook: WebhookMutation;
  /** Mutations that modify a websiteNotification */
  websiteNotifications: WebsiteNotificationMutation;
  workflowCache: WorkflowCacheMutation;
  workflowDeviceTestCaseResult: WorkflowDeviceTestCaseResultMutation;
  workflowJobAppleDeviceRegistrationRequest: WorkflowJobAppleDeviceRegistrationRequestMutation;
  workflowJobApproval: WorkflowJobApprovalMutation;
  workflowRevision: WorkflowRevisionMutation;
  workflowRun: WorkflowRunMutation;
  workflowsInsights: WorkflowsInsightsMutation;
};


export type RootMutation_AccountArgs = {
  accountName?: InputMaybe<Scalars['ID']['input']>;
};


export type RootMutation_AppArgs = {
  appId?: InputMaybe<Scalars['ID']['input']>;
};


export type RootMutation_BuildArgs = {
  buildId?: InputMaybe<Scalars['ID']['input']>;
};

export type RootQuery = {
  __typename?: 'RootQuery';
  /**
   * This is a placeholder field
   * @deprecated Not used.
   */
  _doNotUse?: Maybe<Scalars['String']['output']>;
  /** Top-level query object for querying Accounts. */
  account: AccountQuery;
  /** Top-level query object for querying AccountSSOConfigurationPublicData */
  accountSSOConfigurationPublicData: AccountSsoConfigurationPublicDataQuery;
  agentRuns: AgentRunQuery;
  app: AppQuery;
  /**
   * Look up app by app id
   * @deprecated Use 'byId' field under 'app'.
   */
  appByAppId?: Maybe<App>;
  /** Top-level query object for querying App Store Connect API Keys. */
  appStoreConnectApiKey: AppStoreConnectApiKeyQuery;
  /** Top-level query object for querying Apple Device registration requests. */
  appleDeviceRegistrationRequest: AppleDeviceRegistrationRequestQuery;
  /** Top-level query object for querying AppleDeviceRegistrationRequest publicly. */
  appleDeviceRegistrationRequestPublicData: AppleDeviceRegistrationRequestPublicDataQuery;
  /** Top-level query object for querying Apple distribution certificates. */
  appleDistributionCertificate?: Maybe<AppleDistributionCertificateQuery>;
  /** Top-level query object for querying Apple provisioning profiles. */
  appleProvisioningProfile?: Maybe<AppleProvisioningProfileQuery>;
  /** Top-level query object for querying Apple Teams. */
  appleTeam: AppleTeamQuery;
  asset: AssetQuery;
  /** Top-level query object for querying Account Audit Logs. */
  auditLogs: AuditLogQuery;
  backgroundJobReceipt: BackgroundJobReceiptQuery;
  /** Top-level query object for querying Branchs. */
  branches: BranchQuery;
  /** Top-level query object for querying annotations. */
  buildAnnotations: BuildAnnotationsQuery;
  /** Top-level query object for querying BuildPublicData publicly. */
  buildPublicData: BuildPublicDataQuery;
  builds: BuildQuery;
  /** Top-level query object for querying Channels. */
  channels: ChannelQuery;
  /** Top-level query object for querying Convex Integration information. */
  convexIntegration: ConvexIntegrationQuery;
  /** Top-level query object for querying Deployments. */
  deployments: DeploymentQuery;
  deviceRunSessionArtifacts: DeviceRunSessionArtifactQuery;
  deviceRunSessions: DeviceRunSessionQuery;
  embeddedUpdates: EmbeddedUpdateQuery;
  /** Top-level query object for querying Experimentation configuration. */
  experimentation: ExperimentationQuery;
  expoGoBuild: ExpoGoBuildQuery;
  /** Top-level query object for querying GitHub App information and resources it has access to. */
  githubApp: GitHubAppQuery;
  githubAppRegistrations: GitHubAppRegistrationQuery;
  /** Top-level query object for querying Google Service Account Keys. */
  googleServiceAccountKey: GoogleServiceAccountKeyQuery;
  /** Top-level query object for querying Stripe Invoices. */
  invoice: InvoiceQuery;
  jobRun: JobRunQuery;
  /**
   * If authenticated as a typical end user, this is the appropriate top-level
   * query object
   */
  me?: Maybe<User>;
  /**
   * If authenticated as any type of Actor, this is the appropriate top-level
   * query object
   */
  meActor?: Maybe<Actor>;
  /**
   * If authenticated as any type of human end user (Actor types User or SSOUser),
   * this is the appropriate top-level query object
   */
  meUserActor?: Maybe<UserActor>;
  /** Top-level query object for querying PostHog Integration information. */
  posthogIntegration: PostHogIntegrationQuery;
  /** Top-level query object for querying Runtimes. */
  runtimes: RuntimeQuery;
  sandboxArtifacts: SandboxArtifactQuery;
  sandboxes: SandboxQuery;
  snack: SnackQuery;
  /** Top-level query object for querying Expo status page services. */
  statuspageService: StatuspageServiceQuery;
  submissions: SubmissionQuery;
  turtleBrownfieldArtifacts: TurtleBrownfieldArtifactQuery;
  /** Top-level query object for querying Updates. */
  updates: UpdateQuery;
  /** fetch all updates in a group */
  updatesByGroup: Array<Update>;
  usageBudget: UsageBudgetQuery;
  /** Top-level query object for querying UserActorPublicData publicly. */
  userActorPublicData: UserActorPublicDataQuery;
  /** Top-level query object for querying User Audit Logs. */
  userAuditLogs: UserAuditLogQuery;
  /** Top-level query object for querying UserInvitationPublicData publicly. */
  userInvitationPublicData: UserInvitationPublicDataQuery;
  /** Query interface for user preferences */
  userPreference: UserPreferenceQuery;
  /** Top-level query object for querying Vexo Integration information. */
  vexoIntegration: VexoIntegrationQuery;
  /**
   * If authenticated as a typical end user, this is the appropriate top-level
   * query object
   */
  viewer?: Maybe<User>;
  /** Top-level query object for querying Webhooks. */
  webhook: WebhookQuery;
  workerDeployment: WorkerDeploymentQuery;
  workflowJobs: WorkflowJobQuery;
  workflowRevisions: WorkflowRevisionQuery;
  workflowRuns: WorkflowRunQuery;
  workflows: WorkflowQuery;
};


export type RootQuery_AppByAppIdArgs = {
  appId: Scalars['String']['input'];
};


export type RootQuery_UpdatesByGroupArgs = {
  group: Scalars['ID']['input'];
  platform?: InputMaybe<Scalars['String']['input']>;
};

export type Runtime = {
  __typename?: 'Runtime';
  app: App;
  buildCount: Scalars['Int']['output'];
  builds: AppBuildsConnection;
  createdAt: Scalars['DateTime']['output'];
  deployments: DeploymentsConnection;
  embeddedUpdateCount: Scalars['Int']['output'];
  fingerprint?: Maybe<Fingerprint>;
  firstBuildCreatedAt?: Maybe<Scalars['DateTime']['output']>;
  id: Scalars['ID']['output'];
  isFingerprint: Scalars['Boolean']['output'];
  updatedAt: Scalars['DateTime']['output'];
  updates: AppUpdatesConnection;
  version: Scalars['String']['output'];
};


export type Runtime_BuildCountArgs = {
  channel?: InputMaybe<Scalars['String']['input']>;
  statuses?: InputMaybe<Array<BuildStatus>>;
};


export type Runtime_BuildsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<RuntimeBuildsFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type Runtime_DeploymentsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<RuntimeDeploymentsFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type Runtime_EmbeddedUpdateCountArgs = {
  channel?: InputMaybe<Scalars['String']['input']>;
};


export type Runtime_UpdatesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<RuntimeUpdatesFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

export type RuntimeBuildsFilterInput = {
  channel?: InputMaybe<Scalars['String']['input']>;
  developmentClient?: InputMaybe<Scalars['Boolean']['input']>;
  distributions?: InputMaybe<Array<DistributionType>>;
  platforms?: InputMaybe<Array<AppPlatform>>;
  releaseChannel?: InputMaybe<Scalars['String']['input']>;
  simulator?: InputMaybe<Scalars['Boolean']['input']>;
};

export type RuntimeDeploymentsFilterInput = {
  channel?: InputMaybe<Scalars['String']['input']>;
};

export type RuntimeEdge = {
  __typename?: 'RuntimeEdge';
  cursor: Scalars['String']['output'];
  node: Runtime;
};

export type RuntimeFilterInput = {
  /** Only return runtimes shared with this branch */
  branchId?: InputMaybe<Scalars['String']['input']>;
  runtimeVersions?: InputMaybe<Array<Scalars['String']['input']>>;
  searchTerm?: InputMaybe<Scalars['String']['input']>;
};

export type RuntimeQuery = {
  __typename?: 'RuntimeQuery';
  /** Query a Runtime by ID */
  byId: Runtime;
};


export type RuntimeQuery_ByIdArgs = {
  runtimeId: Scalars['ID']['input'];
};

export type RuntimeUpdatesFilterInput = {
  channel?: InputMaybe<Scalars['String']['input']>;
};

export type RuntimeWithLastActivity = {
  __typename?: 'RuntimeWithLastActivity';
  lastActivityPostgresSerialized: Scalars['String']['output'];
  runtime: Runtime;
};

/** Represents the connection over the runtime edge of an App */
export type RuntimesConnection = {
  __typename?: 'RuntimesConnection';
  edges: Array<RuntimeEdge>;
  pageInfo: PageInfo;
};

/** Represents a human SSO (not robot) actor. */
export type SsoUser = Actor & UserActor & {
  __typename?: 'SSOUser';
  /** Access Tokens belonging to this actor, none at present */
  accessTokens: Array<AccessToken>;
  accounts: Array<Account>;
  /** Coalesced project activity for all apps belonging to all accounts this user belongs to. Only resolves for the viewer. */
  activityTimelineProjectActivities: Array<ActivityTimelineProjectActivity>;
  appCount: Scalars['Int']['output'];
  bestContactEmail?: Maybe<Scalars['String']['output']>;
  created: Scalars['DateTime']['output'];
  /**
   * Lifetime of the credential that authenticated this request.
   * Only resolves for the viewer.
   */
  credentialLifetime: CredentialLifetime;
  /** Discord account linked to a user */
  discordUser?: Maybe<DiscordUser>;
  displayName: Scalars['String']['output'];
  /** Experiments associated with this actor */
  experiments: Array<ActorExperiment>;
  /** Expo Services App installations this user actor has registered for push notifications */
  expoServicesAppNotificationRegistrations: Array<ExpoServicesAppNotificationRegistration>;
  /**
   * Server feature gate values for this actor, optionally filtering by desired gates.
   * Only resolves for the viewer.
   */
  featureGates: Scalars['JSONObject']['output'];
  firstName?: Maybe<Scalars['String']['output']>;
  fullName?: Maybe<Scalars['String']['output']>;
  /**
   * Every GitHub App registration this actor can link a GitHub user through. Includes the default
   * github.com app. An entry is null when that registration failed to resolve; the accompanying
   * error says why.
   */
  githubAppRegistrations: Array<Maybe<GitHubAppRegistration>>;
  /** GitHub.com account linked to a user */
  githubUser?: Maybe<GitHubUser>;
  /**
   * Every GitHub account linked to a user, one per GitHub App registration they have linked
   * through. Includes githubUser.
   */
  githubUsers: Array<GitHubUser>;
  id: Scalars['ID']['output'];
  isExpoAdmin: Scalars['Boolean']['output'];
  isStaffModeEnabled: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  lastName?: Maybe<Scalars['String']['output']>;
  pinnedApps: Array<App>;
  pinnedDashboardViews: Array<PinnedDashboardView>;
  /** @deprecated No longer stored. Use userPreference instead. */
  preferences: UserPreferences;
  /** Associated accounts */
  primaryAccount: Account;
  primaryAccountProfileImageUrl: Scalars['String']['output'];
  /** @deprecated Use primaryAccountProfileImageUrl instead */
  profilePhoto: Scalars['String']['output'];
  /** Snacks associated with this account */
  snacks: Array<Snack>;
  username: Scalars['String']['output'];
  websiteNotificationsPaginated: WebsiteNotificationsConnection;
};


/** Represents a human SSO (not robot) actor. */
export type SsoUser_ActivityTimelineProjectActivitiesArgs = {
  createdBefore?: InputMaybe<Scalars['DateTime']['input']>;
  filterTypes?: InputMaybe<Array<ActivityTimelineProjectActivityType>>;
  limit: Scalars['Int']['input'];
};


/** Represents a human SSO (not robot) actor. */
export type SsoUser_FeatureGatesArgs = {
  filter?: InputMaybe<Array<Scalars['String']['input']>>;
};


/** Represents a human SSO (not robot) actor. */
export type SsoUser_SnacksArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** Represents a human SSO (not robot) actor. */
export type SsoUser_WebsiteNotificationsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

export type SsoUserDataInput = {
  firstName?: InputMaybe<Scalars['String']['input']>;
  lastName?: InputMaybe<Scalars['String']['input']>;
};

export type Sandbox = {
  __typename?: 'Sandbox';
  agentRun?: Maybe<AgentRun>;
  app: App;
  artifacts: Array<SandboxArtifact>;
  createdAt: Scalars['DateTime']['output'];
  finishedAt?: Maybe<Scalars['DateTime']['output']>;
  id: Scalars['ID']['output'];
  lastUsedAt: Scalars['DateTime']['output'];
  maxDurationSeconds?: Maybe<Scalars['Int']['output']>;
  startedAt?: Maybe<Scalars['DateTime']['output']>;
  status: SandboxStatus;
  turtleJobRun: JobRun;
  updatedAt: Scalars['DateTime']['output'];
};

export type SandboxArtifact = {
  __typename?: 'SandboxArtifact';
  createdAt: Scalars['DateTime']['output'];
  downloadUrl?: Maybe<Scalars['String']['output']>;
  fileSizeBytes?: Maybe<Scalars['ByteSize']['output']>;
  filename: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  sandbox: Sandbox;
  updatedAt: Scalars['DateTime']['output'];
};

export type SandboxArtifactQuery = {
  __typename?: 'SandboxArtifactQuery';
  byId: SandboxArtifact;
};


export type SandboxArtifactQuery_ByIdArgs = {
  sandboxArtifactId: Scalars['ID']['input'];
};

export type SandboxConnection = {
  __typename?: 'SandboxConnection';
  edges: Array<SandboxEdge>;
  pageInfo: PageInfo;
};

export type SandboxEdge = {
  __typename?: 'SandboxEdge';
  cursor: Scalars['String']['output'];
  node: Sandbox;
};

export type SandboxFilterInput = {
  statuses?: InputMaybe<Array<SandboxStatus>>;
};

export type SandboxMutation = {
  __typename?: 'SandboxMutation';
  createSandbox: Sandbox;
  stopSandbox: Sandbox;
  touchSandbox: Sandbox;
};


export type SandboxMutation_CreateSandboxArgs = {
  input: CreateSandboxInput;
};


export type SandboxMutation_StopSandboxArgs = {
  sandboxId: Scalars['ID']['input'];
};


export type SandboxMutation_TouchSandboxArgs = {
  sandboxId: Scalars['ID']['input'];
};

export enum SandboxOperatingSystem {
  Linux = 'LINUX',
  Macos = 'MACOS'
}

export type SandboxProjectArchiveInput = {
  gitRef?: InputMaybe<Scalars['String']['input']>;
  url?: InputMaybe<Scalars['String']['input']>;
};

export type SandboxQuery = {
  __typename?: 'SandboxQuery';
  /** Project sandboxes, newest first. An omitted or empty status filter includes all statuses. */
  byAppIdPaginated: SandboxConnection;
  byId: Sandbox;
};


export type SandboxQuery_ByAppIdPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  appId: Scalars['ID']['input'];
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<SandboxFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type SandboxQuery_ByIdArgs = {
  sandboxId: Scalars['ID']['input'];
};

export enum SandboxResourceClass {
  Large = 'LARGE',
  Medium = 'MEDIUM'
}

export enum SandboxStatus {
  Errored = 'ERRORED',
  Running = 'RUNNING',
  Starting = 'STARTING',
  Stopped = 'STOPPED'
}

export type SecondFactorBooleanResult = {
  __typename?: 'SecondFactorBooleanResult';
  success: Scalars['Boolean']['output'];
};

export type SecondFactorDeviceConfiguration = {
  isPrimary: Scalars['Boolean']['input'];
  method: SecondFactorMethod;
  name: Scalars['String']['input'];
};

export type SecondFactorDeviceConfigurationResult = {
  __typename?: 'SecondFactorDeviceConfigurationResult';
  keyURI: Scalars['String']['output'];
  secondFactorDevice: UserSecondFactorDevice;
  secret: Scalars['String']['output'];
};

export type SecondFactorInitiationResult = {
  __typename?: 'SecondFactorInitiationResult';
  configurationResults: Array<SecondFactorDeviceConfigurationResult>;
  plaintextBackupCodes: Array<Scalars['String']['output']>;
};

export enum SecondFactorMethod {
  /** Google Authenticator (TOTP) */
  Authenticator = 'AUTHENTICATOR',
  /**
   * SMS
   * @deprecated No longer supported
   */
  Sms = 'SMS'
}

export type SecondFactorRegenerateBackupCodesResult = {
  __typename?: 'SecondFactorRegenerateBackupCodesResult';
  plaintextBackupCodes: Array<Scalars['String']['output']>;
};

export type SendConvexTeamInviteToVerifiedEmailInput = {
  convexTeamConnectionId: Scalars['ID']['input'];
};

export type SentryInstallation = {
  __typename?: 'SentryInstallation';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  installationId: Scalars['String']['output'];
  orgSlug: Scalars['String']['output'];
};

export type SentryInstallationMutation = {
  __typename?: 'SentryInstallationMutation';
  /** Confirm a pending Sentry installation */
  confirmPendingSentryInstallation: SentryInstallation;
  /** Force delete a Sentry installation from Expo's side */
  deleteSentryInstallation: DeleteSentryInstallationResult;
  /** Generate a Sentry token for an installation */
  generateSentryToken: GenerateSentryTokenResult;
  /** Link a Sentry installation to an Expo account */
  linkSentryInstallationToExpoAccount: PendingSentryInstallation;
};


export type SentryInstallationMutation_ConfirmPendingSentryInstallationArgs = {
  installationId: Scalars['ID']['input'];
};


export type SentryInstallationMutation_DeleteSentryInstallationArgs = {
  accountId: Scalars['ID']['input'];
};


export type SentryInstallationMutation_GenerateSentryTokenArgs = {
  accountId: Scalars['ID']['input'];
};


export type SentryInstallationMutation_LinkSentryInstallationToExpoAccountArgs = {
  input: LinkSentryInstallationToExpoAccountInput;
};

export type SentryIssue = {
  __typename?: 'SentryIssue';
  count?: Maybe<Scalars['Int']['output']>;
  culprit?: Maybe<Scalars['String']['output']>;
  firstSeen?: Maybe<Scalars['DateTime']['output']>;
  id: Scalars['ID']['output'];
  lastSeen?: Maybe<Scalars['DateTime']['output']>;
  latestEvent?: Maybe<SentryIssueEvent>;
  level?: Maybe<Scalars['String']['output']>;
  permalink?: Maybe<Scalars['String']['output']>;
  platform?: Maybe<Scalars['String']['output']>;
  shortId: Scalars['String']['output'];
  status?: Maybe<Scalars['String']['output']>;
  title: Scalars['String']['output'];
  userCount?: Maybe<Scalars['Int']['output']>;
};

export type SentryIssueEvent = {
  __typename?: 'SentryIssueEvent';
  dist?: Maybe<Scalars['String']['output']>;
  environment?: Maybe<Scalars['String']['output']>;
  exceptionType?: Maybe<Scalars['String']['output']>;
  exceptionValue?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  message?: Maybe<Scalars['String']['output']>;
  platform?: Maybe<Scalars['String']['output']>;
  release?: Maybe<Scalars['String']['output']>;
  /** Every frame of the event, most recent call first. */
  stacktrace?: Maybe<Scalars['String']['output']>;
  tags: Array<SentryIssueEventTag>;
  timestamp?: Maybe<Scalars['DateTime']['output']>;
};

export type SentryIssueEventTag = {
  __typename?: 'SentryIssueEventTag';
  key: Scalars['String']['output'];
  value: Scalars['String']['output'];
};

export type SentryProject = {
  __typename?: 'SentryProject';
  app: App;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  issue?: Maybe<SentryIssue>;
  sentryInstallationId: Scalars['ID']['output'];
  sentryProjectId: Scalars['String']['output'];
  sentryProjectSlug: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};


export type SentryProject_IssueArgs = {
  id: Scalars['ID']['input'];
};

export type SentryProjectMutation = {
  __typename?: 'SentryProjectMutation';
  /** Create a Sentry project */
  createSentryProject: SentryProject;
  /** Delete a Sentry project by ID */
  deleteSentryProject: DeleteSentryProjectResult;
};


export type SentryProjectMutation_CreateSentryProjectArgs = {
  input: CreateSentryProjectInput;
};


export type SentryProjectMutation_DeleteSentryProjectArgs = {
  sentryProjectId: Scalars['ID']['input'];
};

/** Whether a project has a Sentry connection for its Sentry-triggered workflows. */
export enum SentryWorkflowConnectionStatus {
  /** A Sentry project is linked to this project. */
  HasWorkflowsIsConnected = 'HAS_WORKFLOWS_IS_CONNECTED',
  /** The project has Sentry-triggered workflows but no connection. */
  HasWorkflowsMissingConnection = 'HAS_WORKFLOWS_MISSING_CONNECTION',
  /** The project has no workflows with an on.sentry trigger. */
  NoSentryWorkflows = 'NO_SENTRY_WORKFLOWS'
}

/**
 * Legacy remote config for SERVE_SIM sessions. Use WEB_PREVIEW_ONLY sessions and
 * WebPreviewOnlyRunSessionRemoteConfig instead.
 */
export type ServeSimRunSessionRemoteConfig = {
  __typename?: 'ServeSimRunSessionRemoteConfig';
  /**
   * Fingerprint of the reverse-tunnel server key for the client to pin. Null when
   * the session does not use local egress.
   */
  egressFingerprint?: Maybe<Scalars['String']['output']>;
  /**
   * Loopback port on the device host that the local egress client must serve
   * through the tunnel. Null when the session does not use local egress.
   */
  egressPort?: Maybe<Scalars['Int']['output']>;
  /**
   * Secret the local egress client presents to the reverse-tunnel endpoint. Null
   * when the session does not use local egress.
   */
  egressToken?: Maybe<Scalars['String']['output']>;
  /**
   * Reverse-tunnel endpoint the local egress client connects to. Null when the
   * session does not use local egress.
   */
  egressUrl?: Maybe<Scalars['String']['output']>;
  /** URL of the preview server, for reaching its API rather than its page. */
  previewApiUrl?: Maybe<Scalars['String']['output']>;
  /** Session token gating the preview. Null when the preview runs ungated. */
  previewToken?: Maybe<Scalars['String']['output']>;
  previewUrl: Scalars['String']['output'];
};

export type SetSupabaseConnectionOrganizationInput = {
  organizationSlug: Scalars['String']['input'];
  supabaseConnectionId: Scalars['ID']['input'];
};

export type SetupConvexProjectInput = {
  appId: Scalars['ID']['input'];
  convexTeamConnectionId: Scalars['ID']['input'];
  deploymentRegion?: InputMaybe<Scalars['String']['input']>;
  projectName: Scalars['String']['input'];
};

export type SetupConvexProjectResult = {
  __typename?: 'SetupConvexProjectResult';
  convexDeploymentName: Scalars['String']['output'];
  convexDeploymentUrl: Scalars['String']['output'];
  convexProject: ConvexProject;
  deployKey: Scalars['String']['output'];
};

export type SetupPostHogProjectInput = {
  appId: Scalars['ID']['input'];
  posthogOrganizationConnectionId: Scalars['ID']['input'];
};

export type SizeBreakdownCategory = {
  __typename?: 'SizeBreakdownCategory';
  assetCount: Scalars['Int']['output'];
  category: Scalars['String']['output'];
  totalBytes: Scalars['Float']['output'];
};

export type Snack = Project & {
  __typename?: 'Snack';
  /** Description of the Snack */
  description: Scalars['String']['output'];
  /** Full name of the Snack, e.g. "@john/mysnack", "@snack/245631" */
  fullName: Scalars['String']['output'];
  /** Has the Snack been run without errors */
  hasBeenRunSuccessfully?: Maybe<Scalars['Boolean']['output']>;
  hashId: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  /** Draft status, which is true when the Snack was not saved explicitly, but auto-saved */
  isDraft: Scalars['Boolean']['output'];
  /** Name of the Snack, e.g. "My Snack" */
  name: Scalars['String']['output'];
  /** Preview image of the running snack */
  previewImage?: Maybe<Scalars['String']['output']>;
  published: Scalars['Boolean']['output'];
  /** SDK version of the snack */
  sdkVersion: Scalars['String']['output'];
  /** Slug name, e.g. "mysnack", "245631" */
  slug: Scalars['String']['output'];
  /** Date and time the Snack was last updated */
  updated: Scalars['DateTime']['output'];
  /** Name of the user that created the Snack, or "snack" when the Snack was saved anonymously */
  username: Scalars['String']['output'];
};

export type SnackQuery = {
  __typename?: 'SnackQuery';
  /** Get snack by hashId */
  byHashId: Snack;
};


export type SnackQuery_ByHashIdArgs = {
  hashId: Scalars['ID']['input'];
};

export type SnapbackAccessTokenResult = {
  __typename?: 'SnapbackAccessTokenResult';
  /** The deployment-api name of the app, used in its URLs */
  appName: Scalars['String']['output'];
  controlPlaneUrl: Scalars['String']['output'];
  environment: Scalars['String']['output'];
  expiresAt: Scalars['DateTime']['output'];
  token: Scalars['String']['output'];
};

export enum SnapbackAccessTokenScope {
  /** The environment, and the deletion of the whole app */
  App = 'APP',
  /** The deployments, releases, rollbacks and reads of one environment */
  Environment = 'ENVIRONMENT'
}

/**
 * One deployment of the app's hosted Snapback backend, as the snapback-deployment-api reported it to www
 * (one row per deploy, the last report wins).
 */
export type SnapbackDeployment = {
  __typename?: 'SnapbackDeployment';
  createdAt: Scalars['DateTime']['output'];
  /** The deployment-api's id of the deploy, shown by the CLI */
  deployId: Scalars['String']['output'];
  environment: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  /** The deployment-api's message: why a deploy failed, or a note */
  message?: Maybe<Scalars['String']['output']>;
  /** The environment's size when this deploy went live (for example standard-0.5); null for a failed deploy and older rows */
  size?: Maybe<Scalars['String']['output']>;
  /** The snapback4 CLI version that deployed */
  snapback4Version?: Maybe<Scalars['String']['output']>;
  /** The Snapback release the environment serves after this deploy; null when the deploy failed */
  snapbackRelease?: Maybe<Scalars['Int']['output']>;
  /** Hash of the deployed sources */
  sourceHash?: Maybe<Scalars['String']['output']>;
  status: SnapbackDeploymentStatus;
  updatedAt: Scalars['DateTime']['output'];
  /** The environment's public URL when this deploy went live; null for a failed deploy and for older rows */
  url?: Maybe<Scalars['String']['output']>;
};

export enum SnapbackDeploymentStatus {
  /** The environment was deleted with its data; a later deploy creates it again */
  Deleted = 'DELETED',
  Failed = 'FAILED',
  Live = 'LIVE'
}

export type SnapbackDeploymentsMutation = {
  __typename?: 'SnapbackDeploymentsMutation';
  /**
   * Create an access token for the snapback-deployment-api (EAS Hosting for backends), scoped to one
   * app and one environment. The viewer must be able to publish the app. An APP token also deletes the
   * whole app (every environment and its data): the viewer must administer the account.
   */
  createAccessToken: SnapbackAccessTokenResult;
};


export type SnapbackDeploymentsMutation_CreateAccessTokenArgs = {
  appId: Scalars['ID']['input'];
  environment: Scalars['String']['input'];
  scope?: InputMaybe<SnapbackAccessTokenScope>;
};

/** The app's hosted Snapback backend, as www knows it from the deployment-api's reports. */
export type SnapbackHosting = {
  __typename?: 'SnapbackHosting';
  /** The app's name on the deployment-api: the project slug and the first 8 characters of its id */
  appName: Scalars['String']['output'];
  /** The latest deployments, most recent first, of every environment or of one; at most 200 */
  deployments: Array<SnapbackDeployment>;
  /** Every environment that deployed at least once and was not deleted since, the most recently deployed first */
  environments: Array<SnapbackHostingEnvironment>;
};


/** The app's hosted Snapback backend, as www knows it from the deployment-api's reports. */
export type SnapbackHosting_DeploymentsArgs = {
  environment?: InputMaybe<Scalars['String']['input']>;
  limit?: InputMaybe<Scalars['Int']['input']>;
};

export type SnapbackHostingEnvironment = {
  __typename?: 'SnapbackHostingEnvironment';
  /** The last deploy reported for the environment, live or failed (never deleted: a deleted environment is not listed) */
  latestDeployment: SnapbackDeployment;
  /**
   * The deploy of the release the environment serves: its latest live deploy, which a later failed deploy
   * does not replace; null when every deploy of the environment failed
   */
  liveDeployment?: Maybe<SnapbackDeployment>;
  name: Scalars['String']['output'];
};

export type SourceMapGroup = {
  android?: InputMaybe<SourceMapSourceInput>;
  ios?: InputMaybe<SourceMapSourceInput>;
};

export type SourceMapSourceInput = {
  bucketKey: Scalars['String']['input'];
  type: SourceMapSourceType;
};

export enum SourceMapSourceType {
  Gcs = 'GCS'
}

export enum StandardOffer {
  /** $29 USD per month, 30 day trial */
  Default = 'DEFAULT',
  /** $800 USD per month */
  Support = 'SUPPORT',
  /** $29 USD per month, 1 year trial */
  YcDeals = 'YC_DEALS',
  /** $348 USD per year, 30 day trial */
  YearlySub = 'YEARLY_SUB'
}

export type StartClaudeConnectionInput = {
  accountId: Scalars['ID']['input'];
};

export type StartGitHubAppRegistrationInput = {
  accountId: Scalars['ID']['input'];
  /** Organization to register the app under; omit to register under the signed-in user's account. */
  org?: InputMaybe<Scalars['String']['input']>;
  /** URL of the GitHub Enterprise instance, e.g. https://github.example.com or https://example.ghe.com. */
  origin: Scalars['String']['input'];
};

export type StartPostHogConnectionResult = PostHogOrganizationConnection | PostHogPendingConnection;

/** Incident for a given component from Expo status page API. */
export type StatuspageIncident = {
  __typename?: 'StatuspageIncident';
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  /** Impact of an incident from Expo status page. */
  impact: StatuspageIncidentImpact;
  name: Scalars['String']['output'];
  resolvedAt?: Maybe<Scalars['DateTime']['output']>;
  /** Shortlink to the incident from Expo status page. */
  shortlink: Scalars['String']['output'];
  /** Current status of an incident from Expo status page. */
  status: StatuspageIncidentStatus;
  updatedAt: Scalars['DateTime']['output'];
  /** List of all updates for an incident from Expo status page. */
  updates: Array<StatuspageIncidentUpdate>;
};

/** Possible Incident impact values from Expo status page API. */
export enum StatuspageIncidentImpact {
  Critical = 'CRITICAL',
  Maintenance = 'MAINTENANCE',
  Major = 'MAJOR',
  Minor = 'MINOR',
  None = 'NONE'
}

/** Possible Incident statuses from Expo status page API. */
export enum StatuspageIncidentStatus {
  Completed = 'COMPLETED',
  Identified = 'IDENTIFIED',
  Investigating = 'INVESTIGATING',
  InProgress = 'IN_PROGRESS',
  Monitoring = 'MONITORING',
  Resolved = 'RESOLVED',
  Scheduled = 'SCHEDULED',
  Verifying = 'VERIFYING'
}

/** Update for an Incident from Expo status page API. */
export type StatuspageIncidentUpdate = {
  __typename?: 'StatuspageIncidentUpdate';
  /** Text of an update from Expo status page. */
  body: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  /** Status set at the moment of update. */
  status: StatuspageIncidentStatus;
};

/** Service monitored by Expo status page. */
export type StatuspageService = {
  __typename?: 'StatuspageService';
  /** Description of a service from Expo status page. */
  description?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  /**
   * List of last incidents for a service from Expo status page (we always query for 50 latest incidents for all services)
   * sorted by createdAt field in descending order.
   * Set activeOnly to exclude resolved incidents and completed maintenance.
   */
  incidents: Array<StatuspageIncident>;
  /** Name of a service monitored by Expo status page. */
  name: StatuspageServiceName;
  /** Current status of a service from Expo status page. */
  status: StatuspageServiceStatus;
};


/** Service monitored by Expo status page. */
export type StatuspageService_IncidentsArgs = {
  activeOnly?: Scalars['Boolean']['input'];
};

/** Name of a service monitored by Expo status page. */
export enum StatuspageServiceName {
  EasBuild = 'EAS_BUILD',
  EasSimulator = 'EAS_SIMULATOR',
  EasSubmit = 'EAS_SUBMIT',
  EasUpdate = 'EAS_UPDATE',
  EasWorkflows = 'EAS_WORKFLOWS',
  GithubApiRequests = 'GITHUB_API_REQUESTS',
  GithubWebhooks = 'GITHUB_WEBHOOKS'
}

export type StatuspageServiceQuery = {
  __typename?: 'StatuspageServiceQuery';
  /** Query services from Expo status page by names. */
  byServiceNames: Array<StatuspageService>;
};


export type StatuspageServiceQuery_ByServiceNamesArgs = {
  serviceNames: Array<StatuspageServiceName>;
};

/** Possible statuses for a service. */
export enum StatuspageServiceStatus {
  DegradedPerformance = 'DEGRADED_PERFORMANCE',
  MajorOutage = 'MAJOR_OUTAGE',
  Operational = 'OPERATIONAL',
  PartialOutage = 'PARTIAL_OUTAGE',
  UnderMaintenance = 'UNDER_MAINTENANCE'
}

export type StripeCoupon = {
  __typename?: 'StripeCoupon';
  amountOff?: Maybe<Scalars['String']['output']>;
  appliesTo?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  percentOff?: Maybe<Scalars['Float']['output']>;
  valid: Scalars['Boolean']['output'];
};

export type StripePrice = {
  __typename?: 'StripePrice';
  id: Scalars['ID']['output'];
};

/** Represents an EAS Submission */
export type Submission = ActivityTimelineProjectActivity & {
  __typename?: 'Submission';
  activityTimestamp: Scalars['DateTime']['output'];
  actor?: Maybe<Actor>;
  androidConfig?: Maybe<AndroidSubmissionConfig>;
  app: App;
  appStoreConnectBuildUpload?: Maybe<AppStoreConnectBuildUpload>;
  archiveUrl?: Maybe<Scalars['String']['output']>;
  canRetry: Scalars['Boolean']['output'];
  cancelingActor?: Maybe<Actor>;
  childSubmission?: Maybe<Submission>;
  completedAt?: Maybe<Scalars['DateTime']['output']>;
  createdAt: Scalars['DateTime']['output'];
  error?: Maybe<SubmissionError>;
  id: Scalars['ID']['output'];
  initiatingActor?: Maybe<Actor>;
  iosConfig?: Maybe<IosSubmissionConfig>;
  jobRun?: Maybe<JobRun>;
  logFiles: Array<Scalars['String']['output']>;
  /** @deprecated Use logFiles instead */
  logsUrl?: Maybe<Scalars['String']['output']>;
  /** Retry time starts after completedAt */
  maxRetryTimeMinutes: Scalars['Int']['output'];
  parentSubmission?: Maybe<Submission>;
  platform: AppPlatform;
  priority?: Maybe<SubmissionPriority>;
  status: SubmissionStatus;
  submittedBuild?: Maybe<Build>;
  updatedAt: Scalars['DateTime']['output'];
  workflowJob?: Maybe<WorkflowJob>;
};

export enum SubmissionAndroidReleaseStatus {
  Completed = 'COMPLETED',
  Draft = 'DRAFT',
  Halted = 'HALTED',
  InProgress = 'IN_PROGRESS'
}

export type SubmissionArchiveSourceInput = {
  /** Required if the archive source type is GCS_BUILD_APPLICATION_ARCHIVE, GCS_BUILD_APPLICATION_ARCHIVE_ORCHESTRATOR or GCS_SUBMIT_ARCHIVE */
  bucketKey?: InputMaybe<Scalars['String']['input']>;
  type: SubmissionArchiveSourceType;
  /** Required if the archive source type is URL */
  url?: InputMaybe<Scalars['String']['input']>;
};

export enum SubmissionArchiveSourceType {
  /** @deprecated Submit with the build ID instead. */
  GcsBuildApplicationArchive = 'GCS_BUILD_APPLICATION_ARCHIVE',
  /** @deprecated Submit with the build ID instead. */
  GcsBuildApplicationArchiveOrchestrator = 'GCS_BUILD_APPLICATION_ARCHIVE_ORCHESTRATOR',
  GcsSubmitArchive = 'GCS_SUBMIT_ARCHIVE',
  Url = 'URL'
}

export type SubmissionError = {
  __typename?: 'SubmissionError';
  errorCode?: Maybe<Scalars['String']['output']>;
  message?: Maybe<Scalars['String']['output']>;
};

export type SubmissionFilter = {
  platform?: InputMaybe<AppPlatform>;
  status?: InputMaybe<SubmissionStatus>;
};

export type SubmissionMutation = {
  __typename?: 'SubmissionMutation';
  /** Cancel an EAS Submit submission */
  cancelSubmission: Submission;
  /** Create an Android EAS Submit submission */
  createAndroidSubmission: CreateSubmissionResult;
  /** Create an iOS EAS Submit submission */
  createIosSubmission: CreateSubmissionResult;
  generateSubmissionArchiveDownloadUrl: Scalars['String']['output'];
  /** Retry an EAS Submit submission */
  retrySubmission: CreateSubmissionResult;
};


export type SubmissionMutation_CancelSubmissionArgs = {
  submissionId: Scalars['ID']['input'];
};


export type SubmissionMutation_CreateAndroidSubmissionArgs = {
  input: CreateAndroidSubmissionInput;
};


export type SubmissionMutation_CreateIosSubmissionArgs = {
  input: CreateIosSubmissionInput;
};


export type SubmissionMutation_GenerateSubmissionArchiveDownloadUrlArgs = {
  submissionId: Scalars['ID']['input'];
};


export type SubmissionMutation_RetrySubmissionArgs = {
  parentSubmissionId: Scalars['ID']['input'];
};

export enum SubmissionPriority {
  High = 'HIGH',
  Normal = 'NORMAL'
}

export type SubmissionQuery = {
  __typename?: 'SubmissionQuery';
  /** Look up EAS Submission by submission ID */
  byId: Submission;
};


export type SubmissionQuery_ByIdArgs = {
  submissionId: Scalars['ID']['input'];
};

export enum SubmissionStatus {
  AwaitingBuild = 'AWAITING_BUILD',
  Canceled = 'CANCELED',
  Errored = 'ERRORED',
  Finished = 'FINISHED',
  InProgress = 'IN_PROGRESS',
  InQueue = 'IN_QUEUE'
}

export type SubscriptionDetails = {
  __typename?: 'SubscriptionDetails';
  addons: Array<AddonDetails>;
  cancelAt?: Maybe<Scalars['DateTime']['output']>;
  concurrencies?: Maybe<Concurrencies>;
  coupon?: Maybe<StripeCoupon>;
  endedAt?: Maybe<Scalars['DateTime']['output']>;
  futureSubscription?: Maybe<FutureSubscription>;
  id: Scalars['ID']['output'];
  isDowngrading?: Maybe<Scalars['Boolean']['output']>;
  meteredBillingStatus: MeteredBillingStatus;
  name?: Maybe<Scalars['String']['output']>;
  nextInvoice?: Maybe<Scalars['DateTime']['output']>;
  nextInvoiceAmountDueCents?: Maybe<Scalars['Int']['output']>;
  paymentFailedAt?: Maybe<Scalars['DateTime']['output']>;
  planEnablement?: Maybe<PlanEnablement>;
  planId?: Maybe<Scalars['String']['output']>;
  price: Scalars['Int']['output'];
  recurringCents?: Maybe<Scalars['Int']['output']>;
  status?: Maybe<Scalars['String']['output']>;
  trialEnd?: Maybe<Scalars['DateTime']['output']>;
  upcomingInvoice?: Maybe<Invoice>;
  willCancel?: Maybe<Scalars['Boolean']['output']>;
};


export type SubscriptionDetails_PlanEnablementArgs = {
  serviceMetric: EasServiceMetric;
};

/** An unresolved finding from Supabase's Security or Performance Advisor (database linter). */
export type SupabaseAdvisorLint = {
  __typename?: 'SupabaseAdvisorLint';
  /** Stable identifier for this finding on this project. */
  cacheKey: Scalars['String']['output'];
  description: Scalars['String']['output'];
  /** Project-specific explanation naming the affected schema object. */
  detail: Scalars['String']['output'];
  /** Affected schema object, e.g. public.todos, when the lint names one. */
  entity?: Maybe<Scalars['String']['output']>;
  level: SupabaseAdvisorLintLevel;
  /** Lint rule identifier, e.g. rls_disabled_in_public. */
  name: Scalars['String']['output'];
  /** Link to the remediation guide, when Supabase provides one. */
  remediation?: Maybe<Scalars['String']['output']>;
  title: Scalars['String']['output'];
};

export enum SupabaseAdvisorLintLevel {
  Error = 'ERROR',
  Info = 'INFO',
  Warn = 'WARN'
}

export enum SupabaseAdvisorType {
  Performance = 'PERFORMANCE',
  Security = 'SECURITY'
}

export type SupabaseConnection = {
  __typename?: 'SupabaseConnection';
  account: Account;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  supabaseOrganizationName: Scalars['String']['output'];
  /** The organization new projects are provisioned under. Chosen at connect time; defaults to the first. */
  supabaseOrganizationSlug: Scalars['String']['output'];
  supabaseProjects: Array<SupabaseProject>;
  updatedAt: Scalars['DateTime']['output'];
};

export type SupabaseConnectionMutation = {
  __typename?: 'SupabaseConnectionMutation';
  /** Begins a Supabase connection: creates the PKCE handoff and returns the authorize URL. */
  beginSupabaseOAuth: SupabaseOAuthStart;
  /**
   * Completes a connection from the browser callback: exchanges the authorization code with the
   * stored PKCE verifier and persists the connection.
   */
  completeSupabaseOAuth: SupabaseConnection;
  /** Removes the Expo-side connection only; the Supabase organization and its projects are preserved. */
  disconnectSupabase: Scalars['ID']['output'];
  /**
   * Live list of Supabase organizations this connection can access (Management API). Used once at
   * connect-time for the org picker — not a type field, so casual connection reads stay cheap.
   */
  listSupabaseOrganizations: Array<SupabaseOrganization>;
  /** Sets which Supabase organization new projects are provisioned under (the connect-time picker). */
  setSupabaseConnectionOrganization: SupabaseConnection;
};


export type SupabaseConnectionMutation_BeginSupabaseOAuthArgs = {
  input: BeginSupabaseOAuthInput;
};


export type SupabaseConnectionMutation_CompleteSupabaseOAuthArgs = {
  input: CompleteSupabaseOAuthInput;
};


export type SupabaseConnectionMutation_DisconnectSupabaseArgs = {
  id: Scalars['ID']['input'];
};


export type SupabaseConnectionMutation_ListSupabaseOrganizationsArgs = {
  accountId: Scalars['ID']['input'];
};


export type SupabaseConnectionMutation_SetSupabaseConnectionOrganizationArgs = {
  input: SetSupabaseConnectionOrganizationInput;
};

/**
 * Handoff for the browser OAuth step. The CLI opens `url`, and once the user authorizes,
 * the website callback completes the connection; the CLI polls for it with `state`.
 */
export type SupabaseOAuthStart = {
  __typename?: 'SupabaseOAuthStart';
  state: Scalars['ID']['output'];
  url: Scalars['String']['output'];
};

export type SupabaseOrganization = {
  __typename?: 'SupabaseOrganization';
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  slug: Scalars['String']['output'];
};

export type SupabaseProject = {
  __typename?: 'SupabaseProject';
  /**
   * Live unresolved lints from the project's Security or Performance Advisor, ordered by severity.
   * Readable with view permission; a token refresh triggered by a read is persisted with elevated
   * privileges. Null when Supabase cannot be reached.
   */
  advisorLints?: Maybe<Array<SupabaseAdvisorLint>>;
  app: App;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  supabaseConnection: SupabaseConnection;
  supabaseProjectName: Scalars['String']['output'];
  supabaseProjectRef: Scalars['String']['output'];
  supabaseProjectUrl: Scalars['String']['output'];
  supabaseRegion: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
};


export type SupabaseProject_AdvisorLintsArgs = {
  type: SupabaseAdvisorType;
};

export type SupabaseProjectMutation = {
  __typename?: 'SupabaseProjectMutation';
  /** Removes the Expo-side project link only; the Supabase project is preserved. */
  deleteSupabaseProject: Scalars['ID']['output'];
  /**
   * Live publishable (anon) key for the app's linked Supabase project (Management API). Never
   * stored — null while the project is still provisioning. Used by the CLI to write EAS env vars.
   */
  fetchSupabasePublishableKey?: Maybe<Scalars['String']['output']>;
  /** Links an existing Supabase project (by ref) to the app. */
  linkSupabaseProject: SupabaseProject;
  /**
   * Schedules an additional hosted Supabase project for selected EAS environments. Does not replace
   * the app's primary linked project — poll the receipt for ref/url/publishableKey in resultData.
   */
  provisionAdditionalSupabaseProject: BackgroundJobReceipt;
  /** Schedules provisioning of a new Supabase project for the app. Poll the returned receipt until success, then read app.supabaseProject. */
  provisionSupabaseProject: BackgroundJobReceipt;
};


export type SupabaseProjectMutation_DeleteSupabaseProjectArgs = {
  id: Scalars['ID']['input'];
};


export type SupabaseProjectMutation_FetchSupabasePublishableKeyArgs = {
  appId: Scalars['ID']['input'];
};


export type SupabaseProjectMutation_LinkSupabaseProjectArgs = {
  input: LinkSupabaseProjectInput;
};


export type SupabaseProjectMutation_ProvisionAdditionalSupabaseProjectArgs = {
  input: ProvisionAdditionalSupabaseProjectInput;
};


export type SupabaseProjectMutation_ProvisionSupabaseProjectArgs = {
  input: ProvisionSupabaseProjectInput;
};

export enum TargetEntityMutationType {
  Create = 'CREATE',
  Delete = 'DELETE',
  Update = 'UPDATE'
}

export type TestNotificationMetadata = {
  __typename?: 'TestNotificationMetadata';
  message: Scalars['String']['output'];
};

export type TimelineActivityConnection = {
  __typename?: 'TimelineActivityConnection';
  edges: Array<TimelineActivityEdge>;
  pageInfo: PageInfo;
};

export type TimelineActivityEdge = {
  __typename?: 'TimelineActivityEdge';
  cursor: Scalars['String']['output'];
  node: ActivityTimelineProjectActivity;
};

export type TimelineActivityFilterInput = {
  channels?: InputMaybe<Array<Scalars['String']['input']>>;
  platforms?: InputMaybe<Array<AppPlatform>>;
  releaseChannels?: InputMaybe<Array<Scalars['String']['input']>>;
  types?: InputMaybe<Array<ActivityTimelineProjectActivityType>>;
};

export type TunnelSignedUrlResult = {
  __typename?: 'TunnelSignedUrlResult';
  label: Scalars['ID']['output'];
  url: Scalars['String']['output'];
};

export type TunnelsMutation = {
  __typename?: 'TunnelsMutation';
  /** Create a signed tunnel URL for an account */
  createSignedTunnelUrl: TunnelSignedUrlResult;
};


export type TunnelsMutation_CreateSignedTunnelUrlArgs = {
  accountId: Scalars['ID']['input'];
};

export type TurtleBrownfieldArtifactMutation = {
  __typename?: 'TurtleBrownfieldArtifactMutation';
  createTurtleBrownfieldArtifact: CreateBrownfieldArtifactResult;
};


export type TurtleBrownfieldArtifactMutation_CreateTurtleBrownfieldArtifactArgs = {
  input: CreateBrownfieldArtifactInput;
};

export type TurtleBrownfieldArtifactQuery = {
  __typename?: 'TurtleBrownfieldArtifactQuery';
  byId: BrownfieldArtifact;
  latestForApp?: Maybe<BrownfieldArtifact>;
};


export type TurtleBrownfieldArtifactQuery_ByIdArgs = {
  turtleBrownfieldArtifactId: Scalars['ID']['input'];
};


export type TurtleBrownfieldArtifactQuery_LatestForAppArgs = {
  appId: Scalars['ID']['input'];
  bundleName: Scalars['String']['input'];
  platform: AppPlatform;
};

/**
 * Everything a client needs to open the ssh connection, reported by the worker once it has dialed
 * the relay. Reading this decrypts the connection secret, so it is gated at account PUBLISH.
 */
export type TurtleSshConnectionConfig = {
  __typename?: 'TurtleSshConnectionConfig';
  host: Scalars['String']['output'];
  reconnecting: Scalars['Boolean']['output'];
  secret: Scalars['String']['output'];
  type: TurtleSshTransportType;
};

export type TurtleSshConnectionConfigInput = {
  reconnecting?: InputMaybe<Scalars['Boolean']['input']>;
  secret: Scalars['String']['input'];
  type: TurtleSshTransportType;
};

export type TurtleSshSession = {
  __typename?: 'TurtleSshSession';
  build?: Maybe<Build>;
  connectionConfig: TurtleSshConnectionConfig;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  initiatingActor?: Maybe<Actor>;
  jobRun?: Maybe<JobRun>;
  sessionSettings: TurtleSshSessionSettings;
  updatedAt: Scalars['DateTime']['output'];
};

export type TurtleSshSessionMutation = {
  __typename?: 'TurtleSshSessionMutation';
  createOrUpdateTurtleSshSession: TurtleSshSession;
};


export type TurtleSshSessionMutation_CreateOrUpdateTurtleSshSessionArgs = {
  connectionConfig: TurtleSshConnectionConfigInput;
  sessionSettings: TurtleSshSessionSettingsInput;
  target: TurtleSshTargetInput;
};

export type TurtleSshSessionSettings = {
  __typename?: 'TurtleSshSessionSettings';
  idleTimeoutSeconds: Scalars['Int']['output'];
};

export type TurtleSshSessionSettingsInput = {
  idleTimeoutSeconds: Scalars['Int']['input'];
};

export type TurtleSshTargetInput = {
  id: Scalars['ID']['input'];
  type: TurtleSshTargetType;
};

export enum TurtleSshTargetType {
  Build = 'BUILD',
  JobRun = 'JOB_RUN'
}

export enum TurtleSshTransportType {
  UptermV1 = 'UPTERM_V1'
}

export type UnavailableServiceUsageMetric = {
  __typename?: 'UnavailableServiceUsageMetric';
  /** User-displayable explanation of why the service's estimate is missing. */
  message: Scalars['String']['output'];
  service: EasService;
};

export type UniqueUsersOverTimeData = {
  __typename?: 'UniqueUsersOverTimeData';
  data: LineChartData;
};

export type Update = ActivityTimelineProjectActivity & {
  __typename?: 'Update';
  activityTimestamp: Scalars['DateTime']['output'];
  actor?: Maybe<Actor>;
  app: App;
  assetHostOverride?: Maybe<Scalars['String']['output']>;
  assetMapUrl?: Maybe<Scalars['String']['output']>;
  awaitingCodeSigningInfo: Scalars['Boolean']['output'];
  branch: UpdateBranch;
  branchId: Scalars['ID']['output'];
  codeSigningInfo?: Maybe<CodeSigningInfo>;
  createdAt: Scalars['DateTime']['output'];
  deployments: DeploymentResult;
  diffReceipts: UpdateDiffReceiptConnection;
  environment?: Maybe<Scalars['EnvironmentVariableEnvironment']['output']>;
  expoGoSDKVersion?: Maybe<Scalars['String']['output']>;
  fingerprint?: Maybe<Fingerprint>;
  gitCommitHash?: Maybe<Scalars['String']['output']>;
  group: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  /** Update query field */
  insights: UpdateInsights;
  isGitWorkingTreeDirty: Scalars['Boolean']['output'];
  isRollBackToEmbedded: Scalars['Boolean']['output'];
  jobRun?: Maybe<JobRun>;
  manifestFragment: Scalars['String']['output'];
  manifestHostOverride?: Maybe<Scalars['String']['output']>;
  manifestPermalink: Scalars['String']['output'];
  message?: Maybe<Scalars['String']['output']>;
  platform: Scalars['String']['output'];
  rolloutControlUpdate?: Maybe<Update>;
  rolloutPercentage?: Maybe<Scalars['Int']['output']>;
  runtime: Runtime;
  /** @deprecated Use 'runtime' field . */
  runtimeVersion: Scalars['String']['output'];
  sourceMapUrl?: Maybe<Scalars['String']['output']>;
  updatedAt: Scalars['DateTime']['output'];
  workflowJob?: Maybe<WorkflowJob>;
};


export type Update_DeploymentsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type Update_DiffReceiptsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<UpdateDiffReceiptFilterInput>;
  first: Scalars['Int']['input'];
  orderBy?: InputMaybe<Array<UpdateDiffReceiptOrderByClause>>;
};

export type UpdateAgentProviderConnectionInput = {
  name?: InputMaybe<Scalars['String']['input']>;
};

export type UpdateBranch = {
  __typename?: 'UpdateBranch';
  app: App;
  appId: Scalars['ID']['output'];
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  latestActivity: Scalars['DateTime']['output'];
  name: Scalars['String']['output'];
  runtimes: RuntimesConnection;
  updateGroups: Array<Array<Update>>;
  updateGroupsPaginated: UpdateGroupsConnection;
  updatedAt: Scalars['DateTime']['output'];
  updates: Array<Update>;
};


export type UpdateBranch_RuntimesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<RuntimeFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type UpdateBranch_UpdateGroupsArgs = {
  filter?: InputMaybe<UpdatesFilter>;
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


export type UpdateBranch_UpdateGroupsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<UpdatesFilterV2>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type UpdateBranch_UpdatesArgs = {
  filter?: InputMaybe<UpdatesFilter>;
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};

export type UpdateBranchMutation = {
  __typename?: 'UpdateBranchMutation';
  /** Create an EAS branch for an app */
  createUpdateBranchForApp: UpdateBranch;
  /**
   * Delete an EAS branch and all of its updates as long as the branch is not being used by any channels
   * @deprecated Use scheduleUpdateBranchDeletion instead
   */
  deleteUpdateBranch: DeleteUpdateBranchResult;
  /**
   * Edit an EAS branch. The branch can be specified either by its ID or
   * with the combination of (appId, name).
   */
  editUpdateBranch: UpdateBranch;
  /** Publish an update group to a branch */
  publishUpdateGroups: Array<Update>;
  /** Delete an EAS branch and all of its updates in the background */
  scheduleUpdateBranchDeletion: BackgroundJobReceipt;
};


export type UpdateBranchMutation_CreateUpdateBranchForAppArgs = {
  appId: Scalars['ID']['input'];
  name: Scalars['String']['input'];
};


export type UpdateBranchMutation_DeleteUpdateBranchArgs = {
  branchId: Scalars['ID']['input'];
};


export type UpdateBranchMutation_EditUpdateBranchArgs = {
  input: EditUpdateBranchInput;
};


export type UpdateBranchMutation_PublishUpdateGroupsArgs = {
  publishUpdateGroupsInput: Array<PublishUpdateGroupInput>;
};


export type UpdateBranchMutation_ScheduleUpdateBranchDeletionArgs = {
  branchId: Scalars['ID']['input'];
};

export type UpdateChannel = {
  __typename?: 'UpdateChannel';
  app: App;
  appId: Scalars['ID']['output'];
  branchMapping: Scalars['String']['output'];
  buildCount: Scalars['Int']['output'];
  buildsAndEmbeddedUpdatesPaginated: ChannelBuildsAndEmbeddedUpdatesConnection;
  createdAt: Scalars['DateTime']['output'];
  embeddedUpdateCount: Scalars['Int']['output'];
  id: Scalars['ID']['output'];
  isPaused: Scalars['Boolean']['output'];
  /** Only allowed publishers (Release Managers, Admins, Owners) may release to a protected channel. */
  isProtected: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  latestRuntimes: ChannelRuntimesConnection;
  name: Scalars['String']['output'];
  runtimeInsights: UpdateChannelRuntimeInsights;
  updateBranches: Array<UpdateBranch>;
  updatedAt: Scalars['DateTime']['output'];
};


export type UpdateChannel_BuildsAndEmbeddedUpdatesPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type UpdateChannel_LatestRuntimesArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type UpdateChannel_UpdateBranchesArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};

export type UpdateChannelMutation = {
  __typename?: 'UpdateChannelMutation';
  /**
   * Create an EAS channel for an app.
   *
   * In order to work with GraphQL formatting, the branchMapping should be a
   * stringified JSON supplied to the mutation as a variable.
   */
  createUpdateChannelForApp: UpdateChannel;
  /**
   * delete an EAS channel that doesn't point to any branches
   * @deprecated Use scheduleUpdateChannelDeletion instead
   */
  deleteUpdateChannel: DeleteUpdateChannelResult;
  /**
   * Edit an EAS channel.
   *
   * In order to work with GraphQL formatting, the branchMapping should be a
   * stringified JSON supplied to the mutation as a variable.
   */
  editUpdateChannel: UpdateChannel;
  /** Pause updates for an EAS channel. */
  pauseUpdateChannel: UpdateChannel;
  /** Protect an EAS channel, so only allowed publishers (Release Managers, Admins, Owners) may release to it. */
  protectUpdateChannel: UpdateChannel;
  /** Resume updates for an EAS channel. */
  resumeUpdateChannel: UpdateChannel;
  /** Delete an EAS channel and all of its builds in the background */
  scheduleUpdateChannelDeletion: BackgroundJobReceipt;
  /** Remove protection from an EAS channel. */
  unprotectUpdateChannel: UpdateChannel;
};


export type UpdateChannelMutation_CreateUpdateChannelForAppArgs = {
  appId: Scalars['ID']['input'];
  branchMapping?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
};


export type UpdateChannelMutation_DeleteUpdateChannelArgs = {
  channelId: Scalars['ID']['input'];
};


export type UpdateChannelMutation_EditUpdateChannelArgs = {
  branchMapping: Scalars['String']['input'];
  channelId: Scalars['ID']['input'];
};


export type UpdateChannelMutation_PauseUpdateChannelArgs = {
  channelId: Scalars['ID']['input'];
};


export type UpdateChannelMutation_ProtectUpdateChannelArgs = {
  channelId: Scalars['ID']['input'];
};


export type UpdateChannelMutation_ResumeUpdateChannelArgs = {
  channelId: Scalars['ID']['input'];
};


export type UpdateChannelMutation_ScheduleUpdateChannelDeletionArgs = {
  channelId: Scalars['ID']['input'];
};


export type UpdateChannelMutation_UnprotectUpdateChannelArgs = {
  channelId: Scalars['ID']['input'];
};

export type UpdateChannelRuntimeInsights = {
  __typename?: 'UpdateChannelRuntimeInsights';
  cumulativeMetricsOverTime: ChannelRuntimeCumulativeMetricsOverTimeData;
  embeddedUpdateTotalUniqueUsers: Scalars['Int']['output'];
  id: Scalars['ID']['output'];
  mostPopularUpdates: Array<Update>;
  uniqueUsersOverTime: UniqueUsersOverTimeData;
};


export type UpdateChannelRuntimeInsights_CumulativeMetricsOverTimeArgs = {
  runtimeVersion: Scalars['String']['input'];
  timespan: InsightsTimespan;
};


export type UpdateChannelRuntimeInsights_EmbeddedUpdateTotalUniqueUsersArgs = {
  runtimeVersion: Scalars['String']['input'];
  timespan: InsightsTimespan;
};


export type UpdateChannelRuntimeInsights_MostPopularUpdatesArgs = {
  runtimeVersion: Scalars['String']['input'];
  timespan: InsightsTimespan;
};


export type UpdateChannelRuntimeInsights_UniqueUsersOverTimeArgs = {
  runtimeVersion: Scalars['String']['input'];
  timespan: InsightsTimespan;
};

export type UpdateDeploymentEdge = {
  __typename?: 'UpdateDeploymentEdge';
  cursor: Scalars['String']['output'];
  node: Deployment;
};

export type UpdateDeploymentsConnection = {
  __typename?: 'UpdateDeploymentsConnection';
  edges: Array<UpdateDeploymentEdge>;
  pageInfo: PageInfo;
};

export type UpdateDeviceRunSessionInput = {
  /**
   * New human-readable label for the session, at most 255 characters after leading
   * and trailing whitespace is trimmed. Pass null to clear the name so clients fall
   * back to identifying the session by id.
   */
  name?: InputMaybe<Scalars['String']['input']>;
  /**
   * Replace the session tags. Tags are trimmed, lowercased and deduplicated.
   * Pass an empty list or null to clear them. Omit to leave tags unchanged.
   */
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type UpdateDiffReceipt = {
  __typename?: 'UpdateDiffReceipt';
  appId: Scalars['ID']['output'];
  baseUpdate?: Maybe<Update>;
  baseUpdateId: Scalars['ID']['output'];
  createdAt: Scalars['DateTime']['output'];
  downloadUrl?: Maybe<Scalars['String']['output']>;
  errorCode?: Maybe<Scalars['String']['output']>;
  errorMessage?: Maybe<Scalars['String']['output']>;
  fileSize?: Maybe<Scalars['Int']['output']>;
  id: Scalars['ID']['output'];
  state: Scalars['String']['output'];
  updateId: Scalars['ID']['output'];
  updatedAt: Scalars['DateTime']['output'];
};

export type UpdateDiffReceiptConnection = {
  __typename?: 'UpdateDiffReceiptConnection';
  edges: Array<UpdateDiffReceiptEdge>;
  pageInfo: PageInfo;
};

export type UpdateDiffReceiptEdge = {
  __typename?: 'UpdateDiffReceiptEdge';
  cursor: Scalars['String']['output'];
  node: UpdateDiffReceipt;
};

export type UpdateDiffReceiptFilterInput = {
  /**
   * Excludes diff receipts whose diffs have been downloaded.
   * Downloads are determined from ClickHouse metrics. Results are
   * approximate when more than 1000 downloaded diffs exist.
   */
  omitDownloadedDiffs?: InputMaybe<Scalars['Boolean']['input']>;
};

export type UpdateDiffReceiptOrderByClause = {
  direction?: InputMaybe<UpdateDiffReceiptOrderByDirection>;
  field: UpdateDiffReceiptOrderByField;
  stateOrder?: InputMaybe<Array<UpdateDiffReceiptStateValue>>;
};

export enum UpdateDiffReceiptOrderByDirection {
  Asc = 'ASC',
  Desc = 'DESC'
}

export enum UpdateDiffReceiptOrderByField {
  CreatedAt = 'CREATED_AT',
  State = 'STATE'
}

export enum UpdateDiffReceiptStateValue {
  Failure = 'FAILURE',
  InProgress = 'IN_PROGRESS',
  Queued = 'QUEUED',
  Success = 'SUCCESS',
  WontCompute = 'WONT_COMPUTE'
}

export type UpdateEnvironmentVariableInput = {
  environments?: InputMaybe<Array<Scalars['EnvironmentVariableEnvironment']['input']>>;
  fileName?: InputMaybe<Scalars['String']['input']>;
  id: Scalars['ID']['input'];
  name?: InputMaybe<Scalars['String']['input']>;
  type?: InputMaybe<EnvironmentSecretType>;
  value?: InputMaybe<Scalars['String']['input']>;
  visibility?: InputMaybe<EnvironmentVariableVisibility>;
};

export type UpdateFilterInput = {
  fingerprintHash?: InputMaybe<Scalars['String']['input']>;
  hasFingerprint?: InputMaybe<Scalars['Boolean']['input']>;
  runtimeVersion?: InputMaybe<Scalars['String']['input']>;
};

export type UpdateGitHubBuildTriggerInput = {
  autoSubmit: Scalars['Boolean']['input'];
  buildProfile: Scalars['String']['input'];
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  executionBehavior: GitHubBuildTriggerExecutionBehavior;
  isActive: Scalars['Boolean']['input'];
  platform: AppPlatform;
  sourcePattern: Scalars['String']['input'];
  submitProfile?: InputMaybe<Scalars['String']['input']>;
  targetPattern?: InputMaybe<Scalars['String']['input']>;
  type: GitHubBuildTriggerType;
};

export type UpdateGitHubJobRunTriggerInput = {
  isActive: Scalars['Boolean']['input'];
  sourcePattern: Scalars['String']['input'];
  targetPattern?: InputMaybe<Scalars['String']['input']>;
};

export type UpdateGitHubRepositorySettingsInput = {
  baseDirectory: Scalars['String']['input'];
};

export type UpdateGroup = {
  __typename?: 'UpdateGroup';
  createdAt: Scalars['DateTime']['output'];
  /** The shared update_group UUID of the member updates. */
  id: Scalars['ID']['output'];
  updates: Array<Update>;
};

export type UpdateGroupEdge = {
  __typename?: 'UpdateGroupEdge';
  cursor: Scalars['String']['output'];
  node: Array<Update>;
};

export type UpdateGroupsConnection = {
  __typename?: 'UpdateGroupsConnection';
  edges: Array<UpdateGroupEdge>;
  pageInfo: PageInfo;
};

export type UpdateIdGroup = {
  android?: InputMaybe<Scalars['ID']['input']>;
  ios?: InputMaybe<Scalars['ID']['input']>;
  web?: InputMaybe<Scalars['ID']['input']>;
};

export type UpdateInfoGroup = {
  android?: InputMaybe<PartialManifest>;
  ios?: InputMaybe<PartialManifest>;
  web?: InputMaybe<PartialManifest>;
};

export type UpdateInsights = {
  __typename?: 'UpdateInsights';
  averageAssetMetrics: Array<AverageAssetMetrics>;
  cumulativeAverageMetrics: CumulativeAverageMetrics;
  cumulativeMetrics: CumulativeMetrics;
  id: Scalars['ID']['output'];
  sizeBreakdownByCategory: Array<SizeBreakdownCategory>;
  totalUniqueUsers: Scalars['Int']['output'];
};


export type UpdateInsights_CumulativeMetricsArgs = {
  timespan: InsightsTimespan;
};


export type UpdateInsights_TotalUniqueUsersArgs = {
  timespan: InsightsTimespan;
};

export type UpdateMutation = {
  __typename?: 'UpdateMutation';
  /** Delete an EAS update group in the background */
  scheduleUpdateGroupDeletion: BackgroundJobReceipt;
  /** Set code signing info for an update */
  setCodeSigningInfo: Update;
  /** Set rollout percentage for an update */
  setRolloutPercentage: Update;
};


export type UpdateMutation_ScheduleUpdateGroupDeletionArgs = {
  group: Scalars['ID']['input'];
};


export type UpdateMutation_SetCodeSigningInfoArgs = {
  codeSigningInfo: CodeSigningInfoInput;
  updateId: Scalars['ID']['input'];
};


export type UpdateMutation_SetRolloutPercentageArgs = {
  percentage: Scalars['Int']['input'];
  updateId: Scalars['ID']['input'];
};

export type UpdateQuery = {
  __typename?: 'UpdateQuery';
  /** Query an Update by ID */
  byId: Update;
};


export type UpdateQuery_ByIdArgs = {
  updateId: Scalars['ID']['input'];
};

export type UpdateRollBackToEmbeddedGroup = {
  android?: InputMaybe<Scalars['Boolean']['input']>;
  ios?: InputMaybe<Scalars['Boolean']['input']>;
  web?: InputMaybe<Scalars['Boolean']['input']>;
};

export type UpdateRolloutInfo = {
  rolloutControlUpdateId?: InputMaybe<Scalars['ID']['input']>;
  rolloutPercentage: Scalars['Int']['input'];
};

export type UpdateRolloutInfoGroup = {
  android?: InputMaybe<UpdateRolloutInfo>;
  ios?: InputMaybe<UpdateRolloutInfo>;
  web?: InputMaybe<UpdateRolloutInfo>;
};

export type UpdateVexoAppInput = {
  domain?: InputMaybe<Scalars['String']['input']>;
  iconUrl?: InputMaybe<Scalars['String']['input']>;
  name?: InputMaybe<Scalars['String']['input']>;
  owner?: InputMaybe<Scalars['String']['input']>;
  slug?: InputMaybe<Scalars['String']['input']>;
};

export type UpdatesFilter = {
  platform?: InputMaybe<AppPlatform>;
  runtimeVersions?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type UpdatesFilterV2 = {
  platform?: InputMaybe<AppPlatform>;
  runtimeVersions?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type UpdatesMetricsData = {
  __typename?: 'UpdatesMetricsData';
  failedInstallsDataset: CumulativeUpdatesDataset;
  installsDataset: CumulativeUpdatesDataset;
  labels: Array<Scalars['String']['output']>;
};

export type UpdatesTimelineConnection = {
  __typename?: 'UpdatesTimelineConnection';
  edges: Array<UpdatesTimelineEdge>;
  pageInfo: PageInfo;
};

export type UpdatesTimelineEdge = {
  __typename?: 'UpdatesTimelineEdge';
  cursor: Scalars['String']['output'];
  node: UpdatesTimelineItem;
};

export type UpdatesTimelineFilter = {
  channel?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<AppPlatform>;
  runtimeVersions?: InputMaybe<Array<Scalars['String']['input']>>;
  /**
   * Case-insensitive substring match on update group message, branch name, and runtime version,
   * plus prefix match on update ID, update group ID, and git commit hash.
   * Embedded updates are matched on channel, runtime version, and ID prefix.
   */
  searchTerm?: InputMaybe<Scalars['String']['input']>;
  types?: InputMaybe<Array<UpdatesTimelineItemType>>;
};

export type UpdatesTimelineItem = EmbeddedUpdate | UpdateGroup;

export enum UpdatesTimelineItemType {
  EmbeddedUpdate = 'EMBEDDED_UPDATE',
  UpdateGroup = 'UPDATE_GROUP'
}

export type UploadEmbeddedUpdateInput = {
  appId: Scalars['ID']['input'];
  channel: Scalars['String']['input'];
  /** UUID baked into the binary by expo-updates at build time (from app.manifest id field). */
  embeddedUpdateId: Scalars['ID']['input'];
  platform: AppPlatform;
  runtimeVersion: Scalars['String']['input'];
  turtleBuildId?: InputMaybe<Scalars['ID']['input']>;
};

export type UploadSession = {
  __typename?: 'UploadSession';
  /** Create an Upload Session for a specific account */
  createAccountScopedUploadSession: Scalars['JSONObject']['output'];
  /** Create an Upload Session for a specific app */
  createAppScopedUploadSession: Scalars['JSONObject']['output'];
  /** Create an Upload Session */
  createUploadSession: Scalars['JSONObject']['output'];
};


export type UploadSession_CreateAccountScopedUploadSessionArgs = {
  accountID: Scalars['ID']['input'];
  type: AccountUploadSessionType;
};


export type UploadSession_CreateAppScopedUploadSessionArgs = {
  appID: Scalars['ID']['input'];
  type: AppUploadSessionType;
};


export type UploadSession_CreateUploadSessionArgs = {
  filename?: InputMaybe<Scalars['String']['input']>;
  type: UploadSessionType;
};

export enum UploadSessionType {
  EasBuildGcsProjectMetadata = 'EAS_BUILD_GCS_PROJECT_METADATA',
  EasBuildGcsProjectSources = 'EAS_BUILD_GCS_PROJECT_SOURCES',
  /** @deprecated Use EAS_BUILD_GCS_PROJECT_SOURCES instead. */
  EasBuildProjectSources = 'EAS_BUILD_PROJECT_SOURCES',
  EasShareGcsAppArchive = 'EAS_SHARE_GCS_APP_ARCHIVE',
  /** @deprecated Use EAS_SUBMIT_GCS_APP_ARCHIVE instead. */
  EasSubmitAppArchive = 'EAS_SUBMIT_APP_ARCHIVE',
  EasSubmitGcsAppArchive = 'EAS_SUBMIT_GCS_APP_ARCHIVE',
  EasUpdateAssetsMetadata = 'EAS_UPDATE_ASSETS_METADATA',
  EasUpdateFingerprint = 'EAS_UPDATE_FINGERPRINT',
  EasUpdateSourceMaps = 'EAS_UPDATE_SOURCE_MAPS'
}

export type UsageBudget = {
  __typename?: 'UsageBudget';
  id: Scalars['ID']['output'];
  limits: UsageBudgetLimits;
  remaining: UsageBudgetRemaining;
};

export type UsageBudgetLimits = {
  __typename?: 'UsageBudgetLimits';
  builds?: Maybe<Scalars['Int']['output']>;
  concurrentSandboxes?: Maybe<Scalars['Int']['output']>;
  sandboxMinutes?: Maybe<Scalars['Int']['output']>;
  simulatorMinutes?: Maybe<Scalars['Int']['output']>;
};

export type UsageBudgetLimitsInput = {
  builds?: InputMaybe<Scalars['Int']['input']>;
  concurrentSandboxes?: InputMaybe<Scalars['Int']['input']>;
  sandboxMinutes?: InputMaybe<Scalars['Int']['input']>;
  simulatorMinutes?: InputMaybe<Scalars['Int']['input']>;
};

export type UsageBudgetMutation = {
  __typename?: 'UsageBudgetMutation';
  createUsageBudget: UsageBudget;
};


export type UsageBudgetMutation_CreateUsageBudgetArgs = {
  limits: UsageBudgetLimitsInput;
};

export type UsageBudgetQuery = {
  __typename?: 'UsageBudgetQuery';
  byId: UsageBudget;
};


export type UsageBudgetQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type UsageBudgetRemaining = {
  __typename?: 'UsageBudgetRemaining';
  /** Available builds, or null when there is no build limit. */
  builds?: Maybe<Scalars['Int']['output']>;
  /** Available sandbox slots, including starting and running sandboxes, or null when unlimited. */
  concurrentSandboxes?: Maybe<Scalars['Int']['output']>;
  /** Available minutes after completed usage and active reservations, or null when unlimited. */
  sandboxMinutes?: Maybe<Scalars['Float']['output']>;
  /** Available minutes after completed usage and active reservations, or null when unlimited. */
  simulatorMinutes?: Maybe<Scalars['Float']['output']>;
};

export type UsageMetricTotal = {
  __typename?: 'UsageMetricTotal';
  billingPeriod: BillingPeriod;
  id: Scalars['ID']['output'];
  overageMetrics: Array<EstimatedOverageAndCost>;
  planMetrics: Array<EstimatedUsage>;
  /** Total cost of overages, in cents */
  totalCost: Scalars['Float']['output'];
  /** Services whose estimates could not be computed and are omitted from the other fields. */
  unavailableServiceUsageMetrics: Array<UnavailableServiceUsageMetric>;
};

export enum UsageMetricType {
  Bandwidth = 'BANDWIDTH',
  Build = 'BUILD',
  Event = 'EVENT',
  Minute = 'MINUTE',
  Request = 'REQUEST',
  Update = 'UPDATE',
  User = 'USER'
}

export enum UsageMetricsGranularity {
  Day = 'DAY',
  Hour = 'HOUR',
  Minute = 'MINUTE',
  Total = 'TOTAL'
}

export type UsageMetricsTimespan = {
  end: Scalars['DateTime']['input'];
  start: Scalars['DateTime']['input'];
};

/** Represents a human (not robot) actor. */
export type User = Actor & UserActor & {
  __typename?: 'User';
  /** Access Tokens belonging to this actor */
  accessTokens: Array<AccessToken>;
  accounts: Array<Account>;
  /** Coalesced project activity for all apps belonging to all accounts this user belongs to. Only resolves for the viewer. */
  activityTimelineProjectActivities: Array<ActivityTimelineProjectActivity>;
  appCount: Scalars['Int']['output'];
  bestContactEmail?: Maybe<Scalars['String']['output']>;
  created: Scalars['DateTime']['output'];
  /**
   * Lifetime of the credential that authenticated this request.
   * Only resolves for the viewer.
   */
  credentialLifetime: CredentialLifetime;
  /** Discord account linked to a user */
  discordUser?: Maybe<DiscordUser>;
  displayName: Scalars['String']['output'];
  email: Scalars['String']['output'];
  emailVerified: Scalars['Boolean']['output'];
  /** Experiments associated with this actor */
  experiments: Array<ActorExperiment>;
  expoServicesAppNotificationRegistrations: Array<ExpoServicesAppNotificationRegistration>;
  /**
   * Server feature gate values for this actor, optionally filtering by desired gates.
   * Only resolves for the viewer.
   */
  featureGates: Scalars['JSONObject']['output'];
  firstName?: Maybe<Scalars['String']['output']>;
  fullName?: Maybe<Scalars['String']['output']>;
  /**
   * Every GitHub App registration this actor can link a GitHub user through. Includes the default
   * github.com app. An entry is null when that registration failed to resolve; the accompanying
   * error says why.
   */
  githubAppRegistrations: Array<Maybe<GitHubAppRegistration>>;
  /** GitHub.com account linked to a user */
  githubUser?: Maybe<GitHubUser>;
  /**
   * Every GitHub account linked to a user, one per GitHub App registration they have linked
   * through. Includes githubUser.
   */
  githubUsers: Array<GitHubUser>;
  hasPassword: Scalars['Boolean']['output'];
  /** Whether this user has any pending user invitations. Only resolves for the viewer. */
  hasPendingUserInvitations: Scalars['Boolean']['output'];
  id: Scalars['ID']['output'];
  isExpoAdmin: Scalars['Boolean']['output'];
  isSecondFactorAuthenticationEnabled: Scalars['Boolean']['output'];
  isStaffModeEnabled: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  lastName?: Maybe<Scalars['String']['output']>;
  newEmailPendingVerification?: Maybe<Scalars['String']['output']>;
  oAuthIdentities: Array<OAuthIdentity>;
  /**
   * The organization created during signup onboarding: the most recently
   * created organization this user owns. Only resolves for the viewer.
   */
  onboardingOrganization?: Maybe<Account>;
  /** Registered passkey credentials */
  passkeyCredentials: Array<UserPasskeyCredential>;
  /** Pending UserInvitations for this user. Only resolves for the viewer. */
  pendingUserInvitations: Array<UserInvitation>;
  pinnedApps: Array<App>;
  pinnedDashboardViews: Array<PinnedDashboardView>;
  /** @deprecated No longer stored. Use userPreference instead. */
  preferences: UserPreferences;
  /** Associated accounts */
  primaryAccount: Account;
  primaryAccountProfileImageUrl: Scalars['String']['output'];
  /** @deprecated Use primaryAccountProfileImageUrl instead */
  profilePhoto: Scalars['String']['output'];
  /** Get all certified second factor authentication methods */
  secondFactorDevices: Array<UserSecondFactorDevice>;
  /** Snacks associated with this account */
  snacks: Array<Snack>;
  username: Scalars['String']['output'];
  websiteNotificationsPaginated: WebsiteNotificationsConnection;
};


/** Represents a human (not robot) actor. */
export type User_ActivityTimelineProjectActivitiesArgs = {
  createdBefore?: InputMaybe<Scalars['DateTime']['input']>;
  filterTypes?: InputMaybe<Array<ActivityTimelineProjectActivityType>>;
  limit: Scalars['Int']['input'];
};


/** Represents a human (not robot) actor. */
export type User_FeatureGatesArgs = {
  filter?: InputMaybe<Array<Scalars['String']['input']>>;
};


/** Represents a human (not robot) actor. */
export type User_SnacksArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** Represents a human (not robot) actor. */
export type User_WebsiteNotificationsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

/** A human user (type User or SSOUser) that can login to the Expo website, use Expo services, and be a member of accounts. */
export type UserActor = {
  /** Access Tokens belonging to this user actor */
  accessTokens: Array<AccessToken>;
  accounts: Array<Account>;
  /**
   * Coalesced project activity for all apps belonging to all accounts this user actor belongs to.
   * Only resolves for the viewer.
   */
  activityTimelineProjectActivities: Array<ActivityTimelineProjectActivity>;
  appCount: Scalars['Int']['output'];
  bestContactEmail?: Maybe<Scalars['String']['output']>;
  created: Scalars['DateTime']['output'];
  /**
   * Lifetime of the credential that authenticated this request.
   * Only resolves for the viewer.
   */
  credentialLifetime: CredentialLifetime;
  /** Discord account linked to a user */
  discordUser?: Maybe<DiscordUser>;
  /**
   * Best-effort human readable name for this human actor for use in user interfaces during action attribution.
   * For example, when displaying a sentence indicating that actor X created a build or published an update.
   */
  displayName: Scalars['String']['output'];
  /** Experiments associated with this actor */
  experiments: Array<ActorExperiment>;
  /** Expo Services App installations this user actor has registered for push notifications */
  expoServicesAppNotificationRegistrations: Array<ExpoServicesAppNotificationRegistration>;
  /**
   * Server feature gate values for this user actor, optionally filtering by desired gates.
   * Only resolves for the viewer.
   */
  featureGates: Scalars['JSONObject']['output'];
  firstName?: Maybe<Scalars['String']['output']>;
  fullName?: Maybe<Scalars['String']['output']>;
  /**
   * Every GitHub App registration this actor can link a GitHub user through. Includes the default
   * github.com app. An entry is null when that registration failed to resolve; the accompanying
   * error says why.
   */
  githubAppRegistrations: Array<Maybe<GitHubAppRegistration>>;
  /** GitHub.com account linked to a user */
  githubUser?: Maybe<GitHubUser>;
  /**
   * Every GitHub account linked to a user, one per GitHub App registration they have linked
   * through. Includes githubUser.
   */
  githubUsers: Array<GitHubUser>;
  id: Scalars['ID']['output'];
  isExpoAdmin: Scalars['Boolean']['output'];
  isStaffModeEnabled: Scalars['Boolean']['output'];
  lastDeletionAttemptTime?: Maybe<Scalars['DateTime']['output']>;
  lastName?: Maybe<Scalars['String']['output']>;
  pinnedApps: Array<App>;
  /** @deprecated No longer stored. Use userPreference instead. */
  preferences: UserPreferences;
  /** Associated accounts */
  primaryAccount: Account;
  primaryAccountProfileImageUrl: Scalars['String']['output'];
  /** @deprecated Use primaryAccountProfileImageUrl instead */
  profilePhoto: Scalars['String']['output'];
  /** Snacks associated with this user's personal account */
  snacks: Array<Snack>;
  username: Scalars['String']['output'];
  websiteNotificationsPaginated: WebsiteNotificationsConnection;
};


/** A human user (type User or SSOUser) that can login to the Expo website, use Expo services, and be a member of accounts. */
export type UserActor_ActivityTimelineProjectActivitiesArgs = {
  createdBefore?: InputMaybe<Scalars['DateTime']['input']>;
  filterTypes?: InputMaybe<Array<ActivityTimelineProjectActivityType>>;
  limit: Scalars['Int']['input'];
};


/** A human user (type User or SSOUser) that can login to the Expo website, use Expo services, and be a member of accounts. */
export type UserActor_FeatureGatesArgs = {
  filter?: InputMaybe<Array<Scalars['String']['input']>>;
};


/** A human user (type User or SSOUser) that can login to the Expo website, use Expo services, and be a member of accounts. */
export type UserActor_SnacksArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};


/** A human user (type User or SSOUser) that can login to the Expo website, use Expo services, and be a member of accounts. */
export type UserActor_WebsiteNotificationsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

/** A human user (type User or SSOUser) that can login to the Expo website, use Expo services, and be a member of accounts. */
export type UserActorPublicData = {
  __typename?: 'UserActorPublicData';
  firstName?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  lastName?: Maybe<Scalars['String']['output']>;
  primaryAccountProfileImageUrl: Scalars['String']['output'];
  /** Snacks associated with this user's personal account */
  snacks: Array<Snack>;
  username: Scalars['String']['output'];
};


/** A human user (type User or SSOUser) that can login to the Expo website, use Expo services, and be a member of accounts. */
export type UserActorPublicData_SnacksArgs = {
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
};

export type UserActorPublicDataQuery = {
  __typename?: 'UserActorPublicDataQuery';
  /** Get UserActorPublicData by username */
  byUsername: UserActorPublicData;
};


export type UserActorPublicDataQuery_ByUsernameArgs = {
  username: Scalars['String']['input'];
};

export enum UserAgentBrowser {
  AndroidMobile = 'ANDROID_MOBILE',
  Chrome = 'CHROME',
  ChromeIos = 'CHROME_IOS',
  Edge = 'EDGE',
  FacebookMobile = 'FACEBOOK_MOBILE',
  Firefox = 'FIREFOX',
  FirefoxIos = 'FIREFOX_IOS',
  InternetExplorer = 'INTERNET_EXPLORER',
  Konqueror = 'KONQUEROR',
  Mozilla = 'MOZILLA',
  Opera = 'OPERA',
  Safari = 'SAFARI',
  SafariMobile = 'SAFARI_MOBILE',
  SamsungInternet = 'SAMSUNG_INTERNET',
  UcBrowser = 'UC_BROWSER'
}

export enum UserAgentOs {
  Android = 'ANDROID',
  ChromeOs = 'CHROME_OS',
  Ios = 'IOS',
  IpadOs = 'IPAD_OS',
  Linux = 'LINUX',
  MacOs = 'MAC_OS',
  Windows = 'WINDOWS'
}

export enum UserAgentPlatform {
  Android = 'ANDROID',
  Apple = 'APPLE',
  Unknown = 'UNKNOWN',
  Web = 'WEB'
}

export type UserAppPinMutation = {
  __typename?: 'UserAppPinMutation';
  pinApp: Scalars['ID']['output'];
  unpinApp?: Maybe<Scalars['ID']['output']>;
};


export type UserAppPinMutation_PinAppArgs = {
  appId: Scalars['ID']['input'];
};


export type UserAppPinMutation_UnpinAppArgs = {
  appId: Scalars['ID']['input'];
};

export type UserAuditLog = {
  __typename?: 'UserAuditLog';
  actor: Actor;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  ip?: Maybe<Scalars['String']['output']>;
  metadata?: Maybe<Scalars['JSONObject']['output']>;
  targetEntityId: Scalars['ID']['output'];
  targetEntityMutationType: TargetEntityMutationType;
  targetEntityTypeName: UserEntityTypeName;
  targetEntityTypePublicName: Scalars['String']['output'];
  userActor: UserActor;
  websiteMessage: Scalars['String']['output'];
};

export type UserAuditLogConnection = {
  __typename?: 'UserAuditLogConnection';
  edges: Array<UserAuditLogEdge>;
  pageInfo: PageInfo;
};

export type UserAuditLogEdge = {
  __typename?: 'UserAuditLogEdge';
  cursor: Scalars['String']['output'];
  node: UserAuditLog;
};

export type UserAuditLogExportInput = {
  createdAfter: Scalars['String']['input'];
  createdBefore: Scalars['String']['input'];
  format: AuditLogsExportFormat;
  targetEntityMutationType?: InputMaybe<Array<TargetEntityMutationType>>;
  targetEntityTypeName?: InputMaybe<Array<UserEntityTypeName>>;
  userId: Scalars['ID']['input'];
};

export type UserAuditLogFilterInput = {
  entityTypes?: InputMaybe<Array<UserEntityTypeName>>;
  mutationTypes?: InputMaybe<Array<TargetEntityMutationType>>;
};

export type UserAuditLogMutation = {
  __typename?: 'UserAuditLogMutation';
  /** Exports User Audit Logs for an user. Returns the ID of the background job receipt. Use BackgroundJobReceiptQuery to get the status of the job. */
  exportUserAuditLogs: BackgroundJobReceipt;
};


export type UserAuditLogMutation_ExportUserAuditLogsArgs = {
  exportInput: UserAuditLogExportInput;
};

export type UserAuditLogQuery = {
  __typename?: 'UserAuditLogQuery';
  /** Audit logs for user */
  byId: UserAuditLog;
  byUserIdPaginated: UserAuditLogConnection;
  typeNamesMap: Array<UserLogNameTypeMapping>;
};


export type UserAuditLogQuery_ByIdArgs = {
  auditLogId: Scalars['ID']['input'];
};


export type UserAuditLogQuery_ByUserIdPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<UserAuditLogFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  userId: Scalars['ID']['input'];
};

export type UserDashboardViewPinMutation = {
  __typename?: 'UserDashboardViewPinMutation';
  pinDashboardView: PinnedDashboardView;
  unpinDashboardView?: Maybe<PinnedDashboardView>;
};


export type UserDashboardViewPinMutation_PinDashboardViewArgs = {
  accountId: Scalars['ID']['input'];
  view: DashboardViewPin;
};


export type UserDashboardViewPinMutation_UnpinDashboardViewArgs = {
  accountId: Scalars['ID']['input'];
};

export type UserDataInput = {
  email?: InputMaybe<Scalars['String']['input']>;
  firstName?: InputMaybe<Scalars['String']['input']>;
  fullName?: InputMaybe<Scalars['String']['input']>;
  id?: InputMaybe<Scalars['ID']['input']>;
  lastName?: InputMaybe<Scalars['String']['input']>;
  profilePhoto?: InputMaybe<Scalars['String']['input']>;
  username?: InputMaybe<Scalars['String']['input']>;
};

export enum UserEntityTypeName {
  AccessTokenEntity = 'AccessTokenEntity',
  DiscordUserEntity = 'DiscordUserEntity',
  GitHubUserEntity = 'GitHubUserEntity',
  OAuthIdentityEntity = 'OAuthIdentityEntity',
  PartnerProvisionedActorEntity = 'PartnerProvisionedActorEntity',
  PasswordEntity = 'PasswordEntity',
  SsoUserEntity = 'SSOUserEntity',
  UserEntity = 'UserEntity',
  UserPasskeyCredentialEntity = 'UserPasskeyCredentialEntity',
  UserPermissionEntity = 'UserPermissionEntity',
  UserSecondFactorBackupCodesEntity = 'UserSecondFactorBackupCodesEntity',
  UserSecondFactorDeviceEntity = 'UserSecondFactorDeviceEntity'
}

/** An pending invitation sent to an email granting membership on an Account. */
export type UserInvitation = {
  __typename?: 'UserInvitation';
  accountName: Scalars['String']['output'];
  /** The profile image URL of the account owner */
  accountProfileImageUrl: Scalars['String']['output'];
  /** Whether the account requires two-factor authentication */
  accountRequiresTwoFactor: Scalars['Boolean']['output'];
  created: Scalars['DateTime']['output'];
  /** Email to which this invitation was sent */
  email: Scalars['String']['output'];
  expires: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  /** If the invite is for an organization or a personal team */
  isForOrganization: Scalars['Boolean']['output'];
  /** Account permissions to be granted upon acceptance of this invitation */
  permissions: Array<Permission>;
  /**
   * Role to be granted upon acceptance of this invitation
   * @deprecated Derive role from permissions instead
   */
  role: Role;
};

export type UserInvitationMutation = {
  __typename?: 'UserInvitationMutation';
  /** Accept UserInvitation by ID. Viewer must have matching email and email must be verified. */
  acceptUserInvitationAsViewer: AcceptUserInvitationResult;
  /**
   * Accept UserInvitation by token. Note that the viewer's email is not required to match
   * the email on the invitation. If viewer's email does match that of the invitation,
   * their email will also be verified.
   */
  acceptUserInvitationByTokenAsViewer: AcceptUserInvitationResult;
  /**
   * Create a UserInvitation for an email that when accepted grants
   * the specified permissions on an Account
   */
  createUserInvitationForAccount: UserInvitation;
  /** Rescind UserInvitation by ID */
  deleteUserInvitation: RescindUserInvitationResult;
  /**
   * Delete UserInvitation by token. Note that the viewer's email is not required to match
   * the email on the invitation.
   */
  deleteUserInvitationByToken: RescindUserInvitationResult;
  /** Re-send UserInivitation by ID */
  resendUserInvitation: UserInvitation;
  /** Update UserInvitation permissions by ID */
  updateUserInvitationPermissions: UserInvitation;
};


export type UserInvitationMutation_AcceptUserInvitationAsViewerArgs = {
  id: Scalars['ID']['input'];
};


export type UserInvitationMutation_AcceptUserInvitationByTokenAsViewerArgs = {
  token: Scalars['ID']['input'];
};


export type UserInvitationMutation_CreateUserInvitationForAccountArgs = {
  accountID: Scalars['ID']['input'];
  email: Scalars['String']['input'];
  permissions: Array<InputMaybe<Permission>>;
};


export type UserInvitationMutation_DeleteUserInvitationArgs = {
  id: Scalars['ID']['input'];
};


export type UserInvitationMutation_DeleteUserInvitationByTokenArgs = {
  token: Scalars['ID']['input'];
};


export type UserInvitationMutation_ResendUserInvitationArgs = {
  id: Scalars['ID']['input'];
};


export type UserInvitationMutation_UpdateUserInvitationPermissionsArgs = {
  invitationID: Scalars['ID']['input'];
  permissions: Array<InputMaybe<Permission>>;
};

/** Publicly visible data for a UserInvitation. */
export type UserInvitationPublicData = {
  __typename?: 'UserInvitationPublicData';
  accountName: Scalars['String']['output'];
  accountProfileImageUrl: Scalars['String']['output'];
  accountProfilePhoto?: Maybe<Scalars['String']['output']>;
  accountRequiresTwoFactor: Scalars['Boolean']['output'];
  created: Scalars['DateTime']['output'];
  email: Scalars['String']['output'];
  expires: Scalars['DateTime']['output'];
  /** Email to which this invitation was sent */
  id: Scalars['ID']['output'];
  isForOrganization: Scalars['Boolean']['output'];
};

export type UserInvitationPublicDataQuery = {
  __typename?: 'UserInvitationPublicDataQuery';
  /** Get UserInvitationPublicData by token */
  byToken: UserInvitationPublicData;
};


export type UserInvitationPublicDataQuery_ByTokenArgs = {
  token: Scalars['ID']['input'];
};

export type UserLogNameTypeMapping = {
  __typename?: 'UserLogNameTypeMapping';
  publicName: Scalars['String']['output'];
  typeName: UserEntityTypeName;
};

/** A passkey credential belonging to a User */
export type UserPasskeyCredential = {
  __typename?: 'UserPasskeyCredential';
  /**
   * Authenticator Attestation Globally Unique Identifier — identifies the authenticator model
   * (e.g., 1Password, iCloud Keychain). See https://passkeydeveloper.github.io/passkey-authenticator-aaguids/explorer/
   */
  aaguid?: Maybe<Scalars['ID']['output']>;
  createdAt: Scalars['DateTime']['output'];
  credentialDeviceType: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  /** Whether the passkey's public key uses a post-quantum signature algorithm (ML-DSA) */
  isPostQuantum: Scalars['Boolean']['output'];
  lastUsedAt?: Maybe<Scalars['DateTime']['output']>;
  name: Scalars['String']['output'];
};

export type UserPermission = {
  __typename?: 'UserPermission';
  actor: Actor;
  /** Composite identifier for this account membership (accountId:actorId) */
  id: Scalars['ID']['output'];
  permissions: Array<Permission>;
  /** @deprecated Derive role from permissions instead */
  role: Role;
  userActor?: Maybe<UserActor>;
};

/** A single user preference key-value pair */
export type UserPreference = {
  __typename?: 'UserPreference';
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  key: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
  value: Scalars['JSON']['output'];
};

/** Mutation interface for user preferences */
export type UserPreferenceMutation = {
  __typename?: 'UserPreferenceMutation';
  /** Delete a user preference by key */
  delete?: Maybe<UserPreference>;
  /** Set a user preference value by key */
  set: UserPreference;
};


/** Mutation interface for user preferences */
export type UserPreferenceMutation_DeleteArgs = {
  key: Scalars['String']['input'];
};


/** Mutation interface for user preferences */
export type UserPreferenceMutation_SetArgs = {
  key: Scalars['String']['input'];
  value: Scalars['JSON']['input'];
};

/** Query interface for user preferences */
export type UserPreferenceQuery = {
  __typename?: 'UserPreferenceQuery';
  /** Get a user preference by key */
  get?: Maybe<UserPreference>;
};


/** Query interface for user preferences */
export type UserPreferenceQuery_GetArgs = {
  key: Scalars['String']['input'];
};

export type UserPreferences = {
  __typename?: 'UserPreferences';
  /** @deprecated No longer stored; always null. */
  onboarding?: Maybe<UserPreferencesOnboarding>;
};

/**
 * Set by website. Used by CLI to continue onboarding process on user's machine - clone repository,
 * install dependencies etc.
 */
export type UserPreferencesOnboarding = {
  __typename?: 'UserPreferencesOnboarding';
  appId: Scalars['ID']['output'];
  deviceType?: Maybe<OnboardingDeviceType>;
  environment?: Maybe<OnboardingEnvironment>;
  isCLIDone?: Maybe<Scalars['Boolean']['output']>;
  lastUsed: Scalars['String']['output'];
  platform?: Maybe<AppPlatform>;
};

/** A second factor device belonging to a User */
export type UserSecondFactorDevice = {
  __typename?: 'UserSecondFactorDevice';
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  isCertified: Scalars['Boolean']['output'];
  isPrimary: Scalars['Boolean']['output'];
  method: SecondFactorMethod;
  name: Scalars['String']['output'];
  smsPhoneNumber?: Maybe<Scalars['String']['output']>;
  updatedAt: Scalars['DateTime']['output'];
  user: User;
};

export enum UserSpecifiedAccountUsage {
  Company = 'COMPANY',
  Personal = 'PERSONAL'
}

export type VexoAccountAccessToken = {
  __typename?: 'VexoAccountAccessToken';
  access_token: Scalars['String']['output'];
  expires_at?: Maybe<Scalars['String']['output']>;
  token_type: Scalars['String']['output'];
};

export type VexoAccountConnection = {
  __typename?: 'VexoAccountConnection';
  accessToken: VexoAccountAccessToken;
  account: Account;
  id: Scalars['ID']['output'];
};

export type VexoAccountConnectionMutation = {
  __typename?: 'VexoAccountConnectionMutation';
  /** Create a Vexo account connection for an Account */
  createVexoAccountConnection: VexoAccountConnection;
  /** Delete a Vexo account connection by ID and revoke the access token */
  revokeAndDeleteVexoAccountConnection: VexoAccountConnection;
};


export type VexoAccountConnectionMutation_CreateVexoAccountConnectionArgs = {
  vexoAccountConnectionData: CreateVexoAccountConnectionInput;
};


export type VexoAccountConnectionMutation_RevokeAndDeleteVexoAccountConnectionArgs = {
  vexoAccountConnectionId: Scalars['ID']['input'];
};

export type VexoApp = {
  __typename?: 'VexoApp';
  app: App;
  domain?: Maybe<Scalars['String']['output']>;
  iconUrl?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  owner: Scalars['String']['output'];
  slug: Scalars['String']['output'];
  vexoIdentifier: Scalars['String']['output'];
};

export type VexoAppMutation = {
  __typename?: 'VexoAppMutation';
  /** Create a Vexo app for an App */
  createVexoApp: VexoApp;
  /** Delete a Vexo app by ID */
  deleteVexoApp: VexoApp;
  /** Update a Vexo app by ID */
  updateVexoApp: VexoApp;
};


export type VexoAppMutation_CreateVexoAppArgs = {
  vexoAppData: CreateVexoAppInput;
};


export type VexoAppMutation_DeleteVexoAppArgs = {
  vexoAppId: Scalars['ID']['input'];
};


export type VexoAppMutation_UpdateVexoAppArgs = {
  vexoAppData: UpdateVexoAppInput;
  vexoAppId: Scalars['ID']['input'];
};

export type VexoIntegrationQuery = {
  __typename?: 'VexoIntegrationQuery';
  clientIdentifier: Scalars['String']['output'];
};

/** Permission info for the viewer on this account, including their effective permissions */
export type ViewerUserPermission = {
  __typename?: 'ViewerUserPermission';
  actor: Actor;
  /**
   * Permissions the viewer can use on this account with the credential used for the request. This
   * includes the implicit permissions of the owner of a personal account. For a scoped credential
   * (scoped session, scoped access token, or scoped JWT), the credential's scopes cap these.
   */
  effectivePermissions: Array<Permission>;
  /** Composite identifier for this viewer account membership (accountId:actorId) */
  id: Scalars['ID']['output'];
  /**
   * Permissions the viewer's actor holds on this account, regardless of the scopes of the
   * credential used for the request. This includes the implicit permissions of the owner of a
   * personal account, unlike UserPermission.permissions. A permission in this list but not in
   * effectivePermissions is held by the actor but not allowed by the credential's scopes.
   */
  permissions: Array<Permission>;
  userActor?: Maybe<UserActor>;
};

export type WebNotificationUpdateReadStateInput = {
  id: Scalars['ID']['input'];
  isRead: Scalars['Boolean']['input'];
};

export type WebPreviewOnlyRunSessionRemoteConfig = {
  __typename?: 'WebPreviewOnlyRunSessionRemoteConfig';
  /**
   * Fingerprint of the reverse-tunnel server key for the client to pin. Null when
   * the session does not use local egress.
   */
  egressFingerprint?: Maybe<Scalars['String']['output']>;
  /**
   * Loopback port on the device host that the local egress client must serve
   * through the tunnel. Null when the session does not use local egress.
   */
  egressPort?: Maybe<Scalars['Int']['output']>;
  /**
   * Secret the local egress client presents to the reverse-tunnel endpoint. Null
   * when the session does not use local egress.
   */
  egressToken?: Maybe<Scalars['String']['output']>;
  /**
   * Reverse-tunnel endpoint the local egress client connects to. Null when the
   * session does not use local egress.
   */
  egressUrl?: Maybe<Scalars['String']['output']>;
  /** URL of the preview server, for reaching its API rather than its page. */
  previewApiUrl?: Maybe<Scalars['String']['output']>;
  /** Session token gating the web preview. Null when the preview runs ungated. */
  webPreviewToken?: Maybe<Scalars['String']['output']>;
  webPreviewUrl: Scalars['String']['output'];
};

export type Webhook = {
  __typename?: 'Webhook';
  appId: Scalars['ID']['output'];
  createdAt: Scalars['DateTime']['output'];
  event: WebhookType;
  id: Scalars['ID']['output'];
  updatedAt: Scalars['DateTime']['output'];
  url: Scalars['String']['output'];
};

export type WebhookFilter = {
  event?: InputMaybe<WebhookType>;
};

export type WebhookInput = {
  event: WebhookType;
  secret: Scalars['String']['input'];
  url: Scalars['String']['input'];
};

export type WebhookMutation = {
  __typename?: 'WebhookMutation';
  /** Create a Webhook */
  createWebhook: Webhook;
  /** Delete a Webhook */
  deleteWebhook: DeleteWebhookResult;
  /** Update a Webhook */
  updateWebhook: Webhook;
};


export type WebhookMutation_CreateWebhookArgs = {
  appId: Scalars['String']['input'];
  webhookInput: WebhookInput;
};


export type WebhookMutation_DeleteWebhookArgs = {
  webhookId: Scalars['ID']['input'];
};


export type WebhookMutation_UpdateWebhookArgs = {
  webhookId: Scalars['ID']['input'];
  webhookInput: WebhookInput;
};

export type WebhookQuery = {
  __typename?: 'WebhookQuery';
  byId: Webhook;
};


export type WebhookQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export enum WebhookType {
  Build = 'BUILD',
  Submit = 'SUBMIT'
}

export type WebsiteNotificationEdge = {
  __typename?: 'WebsiteNotificationEdge';
  cursor: Scalars['String']['output'];
  node: Notification;
};

export type WebsiteNotificationMutation = {
  __typename?: 'WebsiteNotificationMutation';
  updateAllWebsiteNotificationReadStateAsRead: Scalars['Boolean']['output'];
  updateNotificationReadState: Notification;
};


export type WebsiteNotificationMutation_UpdateNotificationReadStateArgs = {
  input: WebNotificationUpdateReadStateInput;
};

export type WebsiteNotificationsConnection = {
  __typename?: 'WebsiteNotificationsConnection';
  edges: Array<WebsiteNotificationEdge>;
  pageInfo: PageInfo;
};

export type WorkerCustomDomain = {
  __typename?: 'WorkerCustomDomain';
  alias: WorkerDeploymentAlias;
  createdAt: Scalars['DateTime']['output'];
  dcvDelegationRecord?: Maybe<CustomDomainDnsRecord>;
  devDomainName: Scalars['DevDomainName']['output'];
  dnsRecord: CustomDomainDnsRecord;
  hostname: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  setup?: Maybe<CustomDomainSetup>;
  updatedAt: Scalars['DateTime']['output'];
  verificationRecord?: Maybe<CustomDomainDnsRecord>;
};

export type WorkerDeployment = ActivityTimelineProjectActivity & {
  __typename?: 'WorkerDeployment';
  activityTimestamp: Scalars['DateTime']['output'];
  actor?: Maybe<Actor>;
  aliases?: Maybe<Array<WorkerDeploymentAlias>>;
  app: App;
  crashes?: Maybe<WorkerDeploymentCrashes>;
  createdAt: Scalars['DateTime']['output'];
  deploymentDomain: Scalars['String']['output'];
  deploymentIdentifier: Scalars['WorkerDeploymentIdentifier']['output'];
  devDomainName: Scalars['DevDomainName']['output'];
  id: Scalars['ID']['output'];
  initiatingActor?: Maybe<Actor>;
  logs?: Maybe<WorkerDeploymentLogs>;
  requests?: Maybe<WorkerDeploymentRequests>;
  signedAssetsURL: Scalars['String']['output'];
  signedDeploymentURL: Scalars['String']['output'];
  subdomain: Scalars['String']['output'];
  url: Scalars['String']['output'];
};


export type WorkerDeployment_CrashesArgs = {
  filters?: InputMaybe<CrashesFilters>;
  timespan: DatasetTimespan;
};


export type WorkerDeployment_LogsArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  timespan: LogsTimespan;
};


export type WorkerDeployment_RequestsArgs = {
  filters?: InputMaybe<RequestsFilters>;
  timespan: DatasetTimespan;
};

export type WorkerDeploymentAlias = {
  __typename?: 'WorkerDeploymentAlias';
  aliasName?: Maybe<Scalars['WorkerDeploymentIdentifier']['output']>;
  createdAt: Scalars['DateTime']['output'];
  deploymentDomain: Scalars['String']['output'];
  devDomainName: Scalars['DevDomainName']['output'];
  id: Scalars['ID']['output'];
  subdomain: Scalars['String']['output'];
  updatedAt: Scalars['DateTime']['output'];
  url: Scalars['String']['output'];
  workerDeployment: WorkerDeployment;
};

export type WorkerDeploymentAliasEdge = {
  __typename?: 'WorkerDeploymentAliasEdge';
  cursor: Scalars['String']['output'];
  node: WorkerDeploymentAlias;
};

export type WorkerDeploymentAliasesConnection = {
  __typename?: 'WorkerDeploymentAliasesConnection';
  edges: Array<WorkerDeploymentAliasEdge>;
  pageInfo: PageInfo;
};

export type WorkerDeploymentCrashEdge = {
  __typename?: 'WorkerDeploymentCrashEdge';
  logs: Array<WorkerDeploymentLogNode>;
  node: WorkerDeploymentCrashNode;
  request?: Maybe<WorkerDeploymentRequestNode>;
};

export enum WorkerDeploymentCrashKind {
  ExceededCpu = 'EXCEEDED_CPU',
  ExceededMemory = 'EXCEEDED_MEMORY',
  ExceededSubrequests = 'EXCEEDED_SUBREQUESTS',
  Generic = 'GENERIC',
  Internal = 'INTERNAL',
  ResponseStreamDisconnected = 'RESPONSE_STREAM_DISCONNECTED'
}

export type WorkerDeploymentCrashNode = {
  __typename?: 'WorkerDeploymentCrashNode';
  crashHash: Scalars['ID']['output'];
  crashKind: WorkerDeploymentCrashKind;
  crashTimestamp: Scalars['DateTime']['output'];
  deploymentIdentifier: Scalars['String']['output'];
  firstStackLine?: Maybe<Scalars['String']['output']>;
  key: Scalars['ID']['output'];
  message: Scalars['String']['output'];
  name: Scalars['String']['output'];
  requestTimestamp: Scalars['DateTime']['output'];
  scriptName: Scalars['String']['output'];
  stack?: Maybe<Array<Scalars['String']['output']>>;
};

export type WorkerDeploymentCrashes = {
  __typename?: 'WorkerDeploymentCrashes';
  byCrashHash: Array<WorkerDeploymentCrashesHashEdge>;
  byName: Array<WorkerDeploymentCrashesNameEdge>;
  interval: Scalars['Int']['output'];
  minRowsWithoutLimit: Scalars['Int']['output'];
  nodes: Array<WorkerDeploymentCrashNode>;
  summary: WorkerDeploymentCrashesAggregationNode;
  timeseries: Array<WorkerDeploymentCrashesTimeseriesEdge>;
};

export type WorkerDeploymentCrashesAggregationNode = {
  __typename?: 'WorkerDeploymentCrashesAggregationNode';
  crashesPerMs?: Maybe<Scalars['Float']['output']>;
  crashesSum: Scalars['Int']['output'];
  distinctCrashes: Scalars['Int']['output'];
  firstOccurredAt: Scalars['DateTime']['output'];
  mostRecentlyOccurredAt: Scalars['DateTime']['output'];
  sampleRate?: Maybe<Scalars['Float']['output']>;
};

export type WorkerDeploymentCrashesHashEdge = {
  __typename?: 'WorkerDeploymentCrashesHashEdge';
  crashHash: Scalars['ID']['output'];
  node: WorkerDeploymentCrashesAggregationNode;
  sample?: Maybe<WorkerDeploymentCrashNode>;
  timeseries: Array<WorkerDeploymentCrashesTimeseriesEdge>;
};

export type WorkerDeploymentCrashesNameEdge = {
  __typename?: 'WorkerDeploymentCrashesNameEdge';
  name: Scalars['String']['output'];
  node: WorkerDeploymentCrashesAggregationNode;
  sample?: Maybe<WorkerDeploymentCrashNode>;
  timeseries: Array<WorkerDeploymentCrashesTimeseriesEdge>;
};

export type WorkerDeploymentCrashesTimeseriesEdge = {
  __typename?: 'WorkerDeploymentCrashesTimeseriesEdge';
  node?: Maybe<WorkerDeploymentCrashesAggregationNode>;
  timestamp: Scalars['DateTime']['output'];
};

export type WorkerDeploymentEdge = {
  __typename?: 'WorkerDeploymentEdge';
  cursor: Scalars['String']['output'];
  node: WorkerDeployment;
};

export enum WorkerDeploymentLogLevel {
  Debug = 'DEBUG',
  Error = 'ERROR',
  Fatal = 'FATAL',
  Info = 'INFO',
  Log = 'LOG',
  Warn = 'WARN'
}

export type WorkerDeploymentLogNode = {
  __typename?: 'WorkerDeploymentLogNode';
  level: WorkerDeploymentLogLevel;
  message: Scalars['String']['output'];
  timestamp: Scalars['DateTime']['output'];
};

export type WorkerDeploymentLogs = {
  __typename?: 'WorkerDeploymentLogs';
  minRowsWithoutLimit?: Maybe<Scalars['Int']['output']>;
  nodes: Array<WorkerDeploymentLogNode>;
};

export type WorkerDeploymentQuery = {
  __typename?: 'WorkerDeploymentQuery';
  byId: WorkerDeployment;
};


export type WorkerDeploymentQuery_ByIdArgs = {
  id: Scalars['ID']['input'];
};

export type WorkerDeploymentRequestEdge = {
  __typename?: 'WorkerDeploymentRequestEdge';
  crash?: Maybe<WorkerDeploymentCrashNode>;
  logs: Array<WorkerDeploymentLogNode>;
  node: WorkerDeploymentRequestNode;
};

export type WorkerDeploymentRequestNode = {
  __typename?: 'WorkerDeploymentRequestNode';
  browserKind?: Maybe<UserAgentBrowser>;
  browserVersion?: Maybe<Scalars['String']['output']>;
  cacheStatus?: Maybe<ResponseCacheStatus>;
  continent?: Maybe<ContinentCode>;
  country?: Maybe<Scalars['String']['output']>;
  deploymentIdentifier: Scalars['String']['output'];
  duration: Scalars['Int']['output'];
  hasCustomDomainOrigin: Scalars['Boolean']['output'];
  isAsset: Scalars['Boolean']['output'];
  isCrash: Scalars['Boolean']['output'];
  isLimitExceeded: Scalars['Boolean']['output'];
  isRejected: Scalars['Boolean']['output'];
  isStaleIfError: Scalars['Boolean']['output'];
  isStaleWhileRevalidate: Scalars['Boolean']['output'];
  isVerifiedBot: Scalars['Boolean']['output'];
  key: Scalars['ID']['output'];
  method: Scalars['String']['output'];
  os?: Maybe<UserAgentOs>;
  pathname: Scalars['String']['output'];
  platform: UserAgentPlatform;
  region?: Maybe<Scalars['String']['output']>;
  requestId: Scalars['WorkerDeploymentRequestID']['output'];
  requestTimestamp: Scalars['DateTime']['output'];
  responseType: ResponseType;
  routerPath?: Maybe<Scalars['String']['output']>;
  scriptName: Scalars['String']['output'];
  search?: Maybe<Scalars['String']['output']>;
  status: Scalars['Int']['output'];
  statusType?: Maybe<ResponseStatusType>;
};

export type WorkerDeploymentRequests = {
  __typename?: 'WorkerDeploymentRequests';
  byBrowser: Array<WorkerDeploymentRequestsBrowserEdge>;
  byCacheStatus: Array<WorkerDeploymentRequestsCacheStatusEdge>;
  byContinent: Array<WorkerDeploymentRequestsContinentEdge>;
  byCountry: Array<WorkerDeploymentRequestsCountryEdge>;
  byMethod: Array<WorkerDeploymentRequestsMethodEdge>;
  byOS: Array<WorkerDeploymentRequestsOperatingSystemEdge>;
  byPathname: Array<WorkerDeploymentRequestsPathnameEdge>;
  byPlatform: Array<WorkerDeploymentRequestsPlatformEdge>;
  byResponseType: Array<WorkerDeploymentRequestsResponseTypeEdge>;
  byStatusType: Array<WorkerDeploymentRequestsStatusTypeEdge>;
  interval: Scalars['Int']['output'];
  minRowsWithoutLimit: Scalars['Int']['output'];
  nodes: Array<WorkerDeploymentRequestNode>;
  summary: WorkerDeploymentRequestsAggregationNode;
  timeseries: Array<WorkerDeploymentRequestsTimeseriesEdge>;
};


export type WorkerDeploymentRequests_ByBrowserArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByCacheStatusArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByContinentArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByCountryArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByMethodArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByOsArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByPathnameArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByPlatformArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByResponseTypeArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};


export type WorkerDeploymentRequests_ByStatusTypeArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  orderBy?: InputMaybe<RequestsOrderBy>;
};

export type WorkerDeploymentRequestsAggregationNode = {
  __typename?: 'WorkerDeploymentRequestsAggregationNode';
  assetsPerMs?: Maybe<Scalars['Float']['output']>;
  assetsSum: Scalars['Int']['output'];
  cacheHitRatio: Scalars['Float']['output'];
  cacheHitRatioP50: Scalars['Float']['output'];
  cacheHitRatioP90: Scalars['Float']['output'];
  cacheHitRatioP99: Scalars['Float']['output'];
  cacheHitsPerMs?: Maybe<Scalars['Float']['output']>;
  cacheHitsSum: Scalars['Int']['output'];
  cachePassRatio: Scalars['Float']['output'];
  cachePassRatioP50: Scalars['Float']['output'];
  cachePassRatioP90: Scalars['Float']['output'];
  cachePassRatioP99: Scalars['Float']['output'];
  clientErrorRatio: Scalars['Float']['output'];
  clientErrorRatioP50: Scalars['Float']['output'];
  clientErrorRatioP90: Scalars['Float']['output'];
  clientErrorRatioP99: Scalars['Float']['output'];
  crashRatio: Scalars['Float']['output'];
  crashRatioP50: Scalars['Float']['output'];
  crashRatioP90: Scalars['Float']['output'];
  crashRatioP99: Scalars['Float']['output'];
  crashesPerMs?: Maybe<Scalars['Float']['output']>;
  crashesSum: Scalars['Int']['output'];
  duration: Scalars['Float']['output'];
  durationP50: Scalars['Float']['output'];
  durationP90: Scalars['Float']['output'];
  durationP99: Scalars['Float']['output'];
  limitExceededPerMs?: Maybe<Scalars['Float']['output']>;
  limitExceededSum: Scalars['Int']['output'];
  requestsPerMs?: Maybe<Scalars['Float']['output']>;
  requestsSum: Scalars['Int']['output'];
  sampleRate?: Maybe<Scalars['Float']['output']>;
  serverErrorRatio: Scalars['Float']['output'];
  serverErrorRatioP50: Scalars['Float']['output'];
  serverErrorRatioP90: Scalars['Float']['output'];
  serverErrorRatioP99: Scalars['Float']['output'];
  staleIfErrorPerMs?: Maybe<Scalars['Float']['output']>;
  staleIfErrorSum: Scalars['Int']['output'];
  staleWhileRevalidatePerMs?: Maybe<Scalars['Float']['output']>;
  staleWhileRevalidateSum: Scalars['Int']['output'];
};

export type WorkerDeploymentRequestsBrowserEdge = {
  __typename?: 'WorkerDeploymentRequestsBrowserEdge';
  browser?: Maybe<UserAgentBrowser>;
  node: WorkerDeploymentRequestsAggregationNode;
};

export type WorkerDeploymentRequestsCacheStatusEdge = {
  __typename?: 'WorkerDeploymentRequestsCacheStatusEdge';
  cacheStatus?: Maybe<ResponseCacheStatus>;
  node: WorkerDeploymentRequestsAggregationNode;
};

export type WorkerDeploymentRequestsContinentEdge = {
  __typename?: 'WorkerDeploymentRequestsContinentEdge';
  continent?: Maybe<ContinentCode>;
  node: WorkerDeploymentRequestsAggregationNode;
};

export type WorkerDeploymentRequestsCountryEdge = {
  __typename?: 'WorkerDeploymentRequestsCountryEdge';
  country?: Maybe<Scalars['String']['output']>;
  node: WorkerDeploymentRequestsAggregationNode;
};

export type WorkerDeploymentRequestsMethodEdge = {
  __typename?: 'WorkerDeploymentRequestsMethodEdge';
  method: Scalars['String']['output'];
  node: WorkerDeploymentRequestsAggregationNode;
};

export type WorkerDeploymentRequestsOperatingSystemEdge = {
  __typename?: 'WorkerDeploymentRequestsOperatingSystemEdge';
  node: WorkerDeploymentRequestsAggregationNode;
  os?: Maybe<UserAgentOs>;
};

export type WorkerDeploymentRequestsPathnameEdge = {
  __typename?: 'WorkerDeploymentRequestsPathnameEdge';
  node: WorkerDeploymentRequestsAggregationNode;
  pathname: Scalars['String']['output'];
};

export type WorkerDeploymentRequestsPlatformEdge = {
  __typename?: 'WorkerDeploymentRequestsPlatformEdge';
  node: WorkerDeploymentRequestsAggregationNode;
  platform: UserAgentPlatform;
};

export type WorkerDeploymentRequestsResponseTypeEdge = {
  __typename?: 'WorkerDeploymentRequestsResponseTypeEdge';
  node: WorkerDeploymentRequestsAggregationNode;
  responseType: ResponseType;
};

export type WorkerDeploymentRequestsStatusTypeEdge = {
  __typename?: 'WorkerDeploymentRequestsStatusTypeEdge';
  node: WorkerDeploymentRequestsAggregationNode;
  statusType?: Maybe<ResponseStatusType>;
};

export type WorkerDeploymentRequestsTimeseriesEdge = {
  __typename?: 'WorkerDeploymentRequestsTimeseriesEdge';
  byBrowser: Array<WorkerDeploymentRequestsBrowserEdge>;
  byCacheStatus: Array<WorkerDeploymentRequestsCacheStatusEdge>;
  byContinent: Array<WorkerDeploymentRequestsContinentEdge>;
  byCountry: Array<WorkerDeploymentRequestsCountryEdge>;
  byMethod: Array<WorkerDeploymentRequestsMethodEdge>;
  byOS: Array<WorkerDeploymentRequestsOperatingSystemEdge>;
  byPathname: Array<WorkerDeploymentRequestsPathnameEdge>;
  byPlatform: Array<WorkerDeploymentRequestsPlatformEdge>;
  byResponseType: Array<WorkerDeploymentRequestsResponseTypeEdge>;
  byStatusType: Array<WorkerDeploymentRequestsStatusTypeEdge>;
  node?: Maybe<WorkerDeploymentRequestsAggregationNode>;
  timestamp: Scalars['DateTime']['output'];
};

export type WorkerDeploymentsConnection = {
  __typename?: 'WorkerDeploymentsConnection';
  edges: Array<WorkerDeploymentEdge>;
  pageInfo: PageInfo;
};

export enum WorkerLoggerLevel {
  Debug = 'DEBUG',
  Error = 'ERROR',
  Fatal = 'FATAL',
  Info = 'INFO',
  Trace = 'TRACE',
  Warn = 'WARN'
}

export type Workflow = {
  __typename?: 'Workflow';
  app: App;
  createdAt: Scalars['DateTime']['output'];
  fileName: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  insights: WorkflowsInsightsWorkflowMetrics;
  name?: Maybe<Scalars['String']['output']>;
  revisionsPaginated: WorkflowRevisionsConnection;
  runsPaginated: WorkflowRunsConnection;
  updatedAt: Scalars['DateTime']['output'];
};


export type Workflow_InsightsArgs = {
  filters?: InputMaybe<WorkflowsInsightsFiltersInput>;
  timespan: WorkflowsInsightsTimespanInput;
};


export type Workflow_RevisionsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};


export type Workflow_RunsPaginatedArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<WorkflowRunFilterInput>;
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
};

export type WorkflowArtifact = {
  __typename?: 'WorkflowArtifact';
  contentType?: Maybe<Scalars['String']['output']>;
  createdAt: Scalars['DateTime']['output'];
  downloadUrl?: Maybe<Scalars['String']['output']>;
  fileSizeBytes?: Maybe<Scalars['Int']['output']>;
  filename: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  jobRun: JobRun;
  /**
   * Opaque JSON attached by the worker at upload time (e.g. the Maestro test screenshot
   * flow/attempt mapping). Interpretation is owned by the client.
   */
  metadata?: Maybe<Scalars['JSONObject']['output']>;
  name: Scalars['String']['output'];
  storageType: WorkflowArtifactStorageType;
  updatedAt: Scalars['DateTime']['output'];
};

export enum WorkflowArtifactStorageType {
  Gcs = 'GCS',
  R2 = 'R2'
}

export type WorkflowCache = {
  __typename?: 'WorkflowCache';
  createdAt: Scalars['DateTime']['output'];
  /** Actor who created this cache. Null if the creating user no longer exists. */
  creatingActor?: Maybe<Actor>;
  /** Git branch name the cache was created from. Null for user-scoped caches. */
  gitBranchName?: Maybe<Scalars['String']['output']>;
  /**
   * Build that created this cache. Null if the cache was created by a job run
   * or the build no longer exists.
   */
  hydratingBuild?: Maybe<Build>;
  /**
   * Job run that created this cache. Null if the cache was created by a build
   * or the job run no longer exists.
   */
  hydratingJobRun?: Maybe<JobRun>;
  id: Scalars['ID']['output'];
  /** Cache key used to identify the cache entry. */
  key: Scalars['String']['output'];
  /**
   * Time the cache was last used to restore, or the creation time if it has
   * never been restored.
   */
  lastAccessedAt: Scalars['DateTime']['output'];
  /** Size of the cache archive in bytes. Null if the cache has not been hydrated yet. */
  sizeBytes?: Maybe<Scalars['Float']['output']>;
};

export type WorkflowCacheMutation = {
  __typename?: 'WorkflowCacheMutation';
  deleteWorkflowCache: WorkflowCache;
};


export type WorkflowCacheMutation_DeleteWorkflowCacheArgs = {
  cacheId: Scalars['ID']['input'];
};

export type WorkflowCachingConfig = {
  __typename?: 'WorkflowCachingConfig';
  /**
   * Whether the ccache compiler cache is enabled. Null if not explicitly
   * configured, in which case the account-level default applies.
   */
  ccacheEnabled?: Maybe<Scalars['Boolean']['output']>;
  /**
   * Whether the Gradle build cache is enabled. Null if not explicitly
   * configured, in which case it is disabled.
   */
  gradleCacheEnabled?: Maybe<Scalars['Boolean']['output']>;
};

export type WorkflowCachingConfigInput = {
  /**
   * Pass true or false to explicitly enable or disable, null to reset to the account-level
   * default, or omit the field to leave it unchanged.
   */
  ccacheEnabled?: InputMaybe<Scalars['Boolean']['input']>;
  /**
   * Pass true or false to explicitly enable or disable, null to reset to the default
   * (disabled), or omit the field to leave it unchanged.
   */
  gradleCacheEnabled?: InputMaybe<Scalars['Boolean']['input']>;
};

/**
 * Grouping key from the [shard N] prefix-stripped error_message. `count` is
 * computed with uniqExact(test_case_result_id) so RMT pre-merge duplicates do
 * not inflate it. Scope: scans ALL status='failed' rows (NOT just
 * is_final_attempt=1) so failures from runs that ultimately passed on retry
 * still surface.
 */
export type WorkflowDeviceTestCaseErrorPattern = {
  __typename?: 'WorkflowDeviceTestCaseErrorPattern';
  count: Scalars['Int']['output'];
  lastSeenAt: Scalars['DateTime']['output'];
  patternKey: Scalars['String']['output'];
  sampleMessage: Scalars['String']['output'];
};

export type WorkflowDeviceTestCaseHistory = {
  __typename?: 'WorkflowDeviceTestCaseHistory';
  errorPatterns: Array<WorkflowDeviceTestCaseErrorPattern>;
  recentRuns: WorkflowDeviceTestCaseRecentRunConnection;
  timeSeries: Array<WorkflowDeviceTestCaseInsightsBucket>;
  totals: WorkflowDeviceTestCaseInsightsTotals;
};


export type WorkflowDeviceTestCaseHistory_ErrorPatternsArgs = {
  first: Scalars['Int']['input'];
};


export type WorkflowDeviceTestCaseHistory_RecentRunsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  first: Scalars['Int']['input'];
};


export type WorkflowDeviceTestCaseHistory_TimeSeriesArgs = {
  granularity: WorkflowDeviceTestCaseInsightsTimeSeriesGranularity;
};

export type WorkflowDeviceTestCaseHistoryFiltersInput = {
  gitRefs?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Runs whose platform is unknown match no platforms filter. */
  platforms?: InputMaybe<Array<AppPlatform>>;
  workflowIds?: InputMaybe<Array<Scalars['ID']['input']>>;
};

export type WorkflowDeviceTestCaseInsights = {
  __typename?: 'WorkflowDeviceTestCaseInsights';
  facets: WorkflowDeviceTestCaseInsightsFacets;
  tests: WorkflowDeviceTestCaseStatConnection;
  timeSeries: Array<WorkflowDeviceTestCaseInsightsBucket>;
  totals: WorkflowDeviceTestCaseInsightsTotals;
};


export type WorkflowDeviceTestCaseInsights_TestsArgs = {
  after?: InputMaybe<Scalars['String']['input']>;
  first: Scalars['Int']['input'];
  search?: InputMaybe<Scalars['String']['input']>;
  sortDirection?: InputMaybe<WorkflowDeviceTestCaseSortDirection>;
  sortField?: InputMaybe<WorkflowDeviceTestCaseStatSortField>;
};


export type WorkflowDeviceTestCaseInsights_TimeSeriesArgs = {
  granularity: WorkflowDeviceTestCaseInsightsTimeSeriesGranularity;
};

/**
 * Mutually exclusive bucket counts (passedClean + flaky + failed = totalRuns for the bucket).
 * Buckets start at the requested timespan start and advance by the granularity interval, so
 * their boundaries follow the requested range. The last bucket is shorter when the timespan is
 * not a whole number of intervals.
 */
export type WorkflowDeviceTestCaseInsightsBucket = {
  __typename?: 'WorkflowDeviceTestCaseInsightsBucket';
  bucketStartAt: Scalars['DateTime']['output'];
  failed: Scalars['Int']['output'];
  flaky: Scalars['Int']['output'];
  passedClean: Scalars['Int']['output'];
};

export type WorkflowDeviceTestCaseInsightsFacets = {
  __typename?: 'WorkflowDeviceTestCaseInsightsFacets';
  gitRefs: Array<Scalars['String']['output']>;
  tags: Array<Scalars['String']['output']>;
  workflows: Array<WorkflowDeviceTestCaseWorkflowFacet>;
};

export type WorkflowDeviceTestCaseInsightsFiltersInput = {
  gitRefs?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Runs whose platform is unknown match no platforms filter. */
  platforms?: InputMaybe<Array<AppPlatform>>;
  statuses?: InputMaybe<Array<WorkflowDeviceTestCaseStatusFilter>>;
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
  workflowIds?: InputMaybe<Array<Scalars['ID']['input']>>;
};

/**
 * A count metric returned for the current window AND the equivalent prior window
 * (start − duration → start). The frontend uses (current, previous) to compute
 * trend deltas. Trend ratios are NOT pre-computed server-side — see
 * WorkflowsInsightsMetric for the equivalent convention.
 *
 * Float (not Int) to match WorkflowsInsightsMetric and avoid the GraphQL Int32
 * ceiling: year-long uniqExact counts on a high-volume project can plausibly
 * exceed 2.1B. Values are integer-valued; the frontend reads them as JS numbers.
 */
export type WorkflowDeviceTestCaseInsightsMetric = {
  __typename?: 'WorkflowDeviceTestCaseInsightsMetric';
  currentValue: Scalars['Float']['output'];
  previousValue: Scalars['Float']['output'];
};

/**
 * Same shape as WorkflowDeviceTestCaseInsightsMetric but nullable on both sides —
 * used for metrics like avgDurationMs / p90DurationMs where "no data in the
 * window" is meaningful and must not collapse to 0.
 */
export type WorkflowDeviceTestCaseInsightsNullableMetric = {
  __typename?: 'WorkflowDeviceTestCaseInsightsNullableMetric';
  currentValue?: Maybe<Scalars['Float']['output']>;
  previousValue?: Maybe<Scalars['Float']['output']>;
};

export enum WorkflowDeviceTestCaseInsightsTimeSeriesGranularity {
  Day = 'DAY',
  Hour = 'HOUR',
  Minute = 'MINUTE'
}

export type WorkflowDeviceTestCaseInsightsTimespanInput = {
  end: Scalars['DateTime']['input'];
  start: Scalars['DateTime']['input'];
};

/**
 * Raw counts only (paired with previous-window values). Pass rate, flake rate,
 * and trends are computed in the frontend from the (currentValue, previousValue)
 * pair on each metric.
 *
 * totalRuns = passedCleanCount + flakyCount + failedCount (over is_final_attempt=1 rows).
 * platforms splits totalRuns by platform.
 * distinctFlakyTestCount cannot be derived in the frontend from per-test rows
 * because pagination means the frontend doesn't see all test paths.
 */
export type WorkflowDeviceTestCaseInsightsTotals = {
  __typename?: 'WorkflowDeviceTestCaseInsightsTotals';
  avgDurationMs: WorkflowDeviceTestCaseInsightsNullableMetric;
  distinctFlakyTestCount: WorkflowDeviceTestCaseInsightsMetric;
  failedCount: WorkflowDeviceTestCaseInsightsMetric;
  flakyCount: WorkflowDeviceTestCaseInsightsMetric;
  p90DurationMs: WorkflowDeviceTestCaseInsightsNullableMetric;
  passedCleanCount: WorkflowDeviceTestCaseInsightsMetric;
  /**
   * One entry per platform with runs in the current or previous window, in the order iOS,
   * Android, unknown.
   */
  platforms: Array<WorkflowDeviceTestCasePlatformTotals>;
  totalRuns: WorkflowDeviceTestCaseInsightsMetric;
};

export type WorkflowDeviceTestCasePlatformTotals = {
  __typename?: 'WorkflowDeviceTestCasePlatformTotals';
  distinctTestCount: WorkflowDeviceTestCaseInsightsMetric;
  /**
   * Null for runs whose platform could not be derived: Maestro runs in custom jobs, and
   * runs ingested before the platform was recorded.
   */
  platform?: Maybe<AppPlatform>;
  totalRuns: WorkflowDeviceTestCaseInsightsMetric;
};

/**
 * One row per execution (is_final_attempt=1). The is_flaky boolean drives the
 * FLAKY pill — no per-attempt timeline is exposed in v1.
 */
export type WorkflowDeviceTestCaseRecentRun = {
  __typename?: 'WorkflowDeviceTestCaseRecentRun';
  commitSha?: Maybe<Scalars['String']['output']>;
  createdAt: Scalars['DateTime']['output'];
  durationMs?: Maybe<Scalars['Int']['output']>;
  gitRef?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  isFlaky: Scalars['Boolean']['output'];
  status: WorkflowDeviceTestCaseStatus;
  workflowRunId: Scalars['ID']['output'];
  workflowRunName: Scalars['String']['output'];
};

export type WorkflowDeviceTestCaseRecentRunConnection = {
  __typename?: 'WorkflowDeviceTestCaseRecentRunConnection';
  edges: Array<WorkflowDeviceTestCaseRecentRunEdge>;
  pageInfo: PageInfo;
  totalCount: Scalars['Int']['output'];
};

export type WorkflowDeviceTestCaseRecentRunEdge = {
  __typename?: 'WorkflowDeviceTestCaseRecentRunEdge';
  cursor: Scalars['String']['output'];
  node: WorkflowDeviceTestCaseRecentRun;
};

/** A device test case result from a Maestro test execution. */
export type WorkflowDeviceTestCaseResult = {
  __typename?: 'WorkflowDeviceTestCaseResult';
  createdAt: Scalars['DateTime']['output'];
  duration?: Maybe<Scalars['Int']['output']>;
  errorMessage?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  path: Scalars['String']['output'];
  properties?: Maybe<Scalars['JSONObject']['output']>;
  /** 0-indexed attempt number. 0 = first attempt, 1 = first retry, etc. */
  retryCount?: Maybe<Scalars['Int']['output']>;
  status: WorkflowDeviceTestCaseStatus;
  tags?: Maybe<Array<Scalars['String']['output']>>;
  updatedAt: Scalars['DateTime']['output'];
};

export type WorkflowDeviceTestCaseResultInput = {
  /** Execution time in milliseconds. Must be non-negative. */
  duration?: InputMaybe<Scalars['Int']['input']>;
  /** Error message if failed. Truncated to 4096 characters. */
  errorMessage?: InputMaybe<Scalars['String']['input']>;
  /** Test case name (e.g., "login", "checkout"). Max 255 characters. */
  name: Scalars['String']['input'];
  /**
   * Path to the test file (e.g., "flows/login.yaml"). Max 1024 characters.
   * Used as natural key for deduplication.
   */
  path: Scalars['String']['input'];
  /** Custom properties from test configuration. Stored as key-value pairs. */
  properties?: InputMaybe<Scalars['JSONObject']['input']>;
  /** 0-indexed attempt number for this test case. 0 = first attempt, 1 = first retry, etc. */
  retryCount?: InputMaybe<Scalars['Int']['input']>;
  /** Execution result. */
  status: WorkflowDeviceTestCaseStatus;
  /** Tags defined in the test config. Each tag max 255 characters. */
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type WorkflowDeviceTestCaseResultMutation = {
  __typename?: 'WorkflowDeviceTestCaseResultMutation';
  /**
   * Create device test case results for a workflow job.
   * Results are immutable - once created, subsequent calls are no-ops.
   */
  createWorkflowDeviceTestCaseResults: Array<WorkflowDeviceTestCaseResult>;
};


export type WorkflowDeviceTestCaseResultMutation_CreateWorkflowDeviceTestCaseResultsArgs = {
  input: CreateWorkflowDeviceTestCaseResultsInput;
};

export enum WorkflowDeviceTestCaseSortDirection {
  Asc = 'ASC',
  Desc = 'DESC'
}

export type WorkflowDeviceTestCaseStat = {
  __typename?: 'WorkflowDeviceTestCaseStat';
  avgDurationMs?: Maybe<Scalars['Int']['output']>;
  failedCount: Scalars['Int']['output'];
  flakyCount: Scalars['Int']['output'];
  lastRunAt: Scalars['DateTime']['output'];
  lastRunIsFlaky: Scalars['Boolean']['output'];
  lastRunStatus: WorkflowDeviceTestCaseStatus;
  name: Scalars['String']['output'];
  p90DurationMs?: Maybe<Scalars['Int']['output']>;
  passedCleanCount: Scalars['Int']['output'];
  path: Scalars['String']['output'];
  totalRuns: Scalars['Int']['output'];
};

export type WorkflowDeviceTestCaseStatConnection = {
  __typename?: 'WorkflowDeviceTestCaseStatConnection';
  edges: Array<WorkflowDeviceTestCaseStatEdge>;
  pageInfo: PageInfo;
  totalCount: Scalars['Int']['output'];
};

export type WorkflowDeviceTestCaseStatEdge = {
  __typename?: 'WorkflowDeviceTestCaseStatEdge';
  cursor: Scalars['String']['output'];
  node: WorkflowDeviceTestCaseStat;
};

export enum WorkflowDeviceTestCaseStatSortField {
  Fails = 'FAILS',
  Flakes = 'FLAKES',
  FlakeRate = 'FLAKE_RATE',
  LastRun = 'LAST_RUN',
  P90Duration = 'P90_DURATION',
  PassRate = 'PASS_RATE',
  Runs = 'RUNS'
}

/** Status of a device test case execution. */
export enum WorkflowDeviceTestCaseStatus {
  Failed = 'FAILED',
  Passed = 'PASSED'
}

/**
 * Mutually exclusive — matches the chart bucket semantics (passedClean / flaky / failed).
 * PASSED_CLEAN  = is_final_attempt=1 AND status=passed AND is_flaky=0
 * FLAKY         = is_final_attempt=1 AND is_flaky=1 (still a pass, just with retries)
 * FAILED        = is_final_attempt=1 AND status=failed
 */
export enum WorkflowDeviceTestCaseStatusFilter {
  Failed = 'FAILED',
  Flaky = 'FLAKY',
  PassedClean = 'PASSED_CLEAN'
}

export type WorkflowDeviceTestCaseWorkflowFacet = {
  __typename?: 'WorkflowDeviceTestCaseWorkflowFacet';
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
};

export type WorkflowDispatchInput = {
  __typename?: 'WorkflowDispatchInput';
  default?: Maybe<Scalars['JSON']['output']>;
  description?: Maybe<Scalars['String']['output']>;
  name: Scalars['String']['output'];
  options?: Maybe<Array<Scalars['String']['output']>>;
  required: Scalars['Boolean']['output'];
  type: WorkflowDispatchInputType;
};

export enum WorkflowDispatchInputType {
  Boolean = 'BOOLEAN',
  Choice = 'CHOICE',
  Environment = 'ENVIRONMENT',
  Number = 'NUMBER',
  String = 'STRING'
}

export type WorkflowJob = {
  __typename?: 'WorkflowJob';
  allDeviceTestCaseResults: Array<WorkflowDeviceTestCaseResult>;
  approvals: Array<WorkflowJobApproval>;
  /**
   * The workflow run started by a WORKFLOW_CALL job. Null for other job types, while the
   * called run is not created yet, and for a failed call that never started a run. A call
   * job copied by "re-run from failed jobs" resolves to the called run of the attempt it
   * was copied from.
   */
  childWorkflowRun?: Maybe<WorkflowRun>;
  createdAt: Scalars['DateTime']['output'];
  credentialsAppleDeviceRegistrationRequest?: Maybe<AppleDeviceRegistrationRequest>;
  /**
   * All test case attempt rows produced by this job's own execution (turtle job
   * run), ordered by path then retryCount. Unlike allDeviceTestCaseResults,
   * this never includes rows from other jobs in the workflow retry chain.
   */
  deviceTestCaseResultAttempts: Array<WorkflowDeviceTestCaseResult>;
  environment?: Maybe<Scalars['String']['output']>;
  errors: Array<WorkflowJobError>;
  id: Scalars['ID']['output'];
  key: Scalars['String']['output'];
  name: Scalars['String']['output'];
  outputs: Scalars['JSONObject']['output'];
  requiredJobKeys: Array<Scalars['String']['output']>;
  /**
   * Updates in the group being rolled out by an UPDATE_ROLLOUT job, resolved from the job's
   * update_group_id output. Empty for other job types or when the group has no updates.
   */
  rolloutUpdateGroup: Array<Update>;
  /**
   * Why the server skipped this job without running it. Null for jobs that
   * were not skipped and for jobs created before the reason was recorded.
   */
  skipReason?: Maybe<WorkflowJobSkipReason>;
  status: WorkflowJobStatus;
  turtleBuild?: Maybe<Build>;
  turtleJobRun?: Maybe<JobRun>;
  turtleSubmission?: Maybe<Submission>;
  type: WorkflowJobType;
  updatedAt: Scalars['DateTime']['output'];
  workflowRun: WorkflowRun;
};

export type WorkflowJobAppleDeviceRegistrationRequestMutation = {
  __typename?: 'WorkflowJobAppleDeviceRegistrationRequestMutation';
  /** Mark the workflow apple-device-registration-request job successful after reviewing the registered device. */
  approveAppleDeviceRegistration: WorkflowJob;
  /** Fail the workflow apple-device-registration-request job after reviewing the registered device. */
  rejectAppleDeviceRegistration: WorkflowJob;
};


export type WorkflowJobAppleDeviceRegistrationRequestMutation_ApproveAppleDeviceRegistrationArgs = {
  appleDeviceId: Scalars['ID']['input'];
  workflowJobId: Scalars['ID']['input'];
};


export type WorkflowJobAppleDeviceRegistrationRequestMutation_RejectAppleDeviceRegistrationArgs = {
  appleDeviceId: Scalars['ID']['input'];
  workflowJobId: Scalars['ID']['input'];
};

export type WorkflowJobApproval = {
  __typename?: 'WorkflowJobApproval';
  createdAt: Scalars['DateTime']['output'];
  decision: WorkflowJobReviewDecision;
  id: Scalars['ID']['output'];
  reviewingActor?: Maybe<Actor>;
  updatedAt: Scalars['DateTime']['output'];
  workflowJob: WorkflowJob;
};

export type WorkflowJobApprovalMutation = {
  __typename?: 'WorkflowJobApprovalMutation';
  setWorkflowJobApprovalDecision: WorkflowJobApproval;
};


export type WorkflowJobApprovalMutation_SetWorkflowJobApprovalDecisionArgs = {
  decision: WorkflowJobReviewDecision;
  workflowJobId: Scalars['ID']['input'];
};

export type WorkflowJobError = {
  __typename?: 'WorkflowJobError';
  message: Scalars['String']['output'];
  title: Scalars['String']['output'];
};

export type WorkflowJobQuery = {
  __typename?: 'WorkflowJobQuery';
  byId: WorkflowJob;
};


export type WorkflowJobQuery_ByIdArgs = {
  workflowJobId: Scalars['ID']['input'];
};

export enum WorkflowJobReviewDecision {
  Approved = 'APPROVED',
  Rejected = 'REJECTED'
}

export type WorkflowJobSkipReason = WorkflowJobSkipReasonIfConditionNotMet | WorkflowJobSkipReasonUnsuccessfulDependencies;

export type WorkflowJobSkipReasonDependency = {
  __typename?: 'WorkflowJobSkipReasonDependency';
  key: Scalars['String']['output'];
  name: Scalars['String']['output'];
  status: WorkflowJobStatus;
};

export type WorkflowJobSkipReasonIfConditionNotMet = {
  __typename?: 'WorkflowJobSkipReasonIfConditionNotMet';
  /** The job's if expression as written in the workflow YAML. */
  condition: Scalars['String']['output'];
};

export type WorkflowJobSkipReasonUnsuccessfulDependencies = {
  __typename?: 'WorkflowJobSkipReasonUnsuccessfulDependencies';
  dependencies: Array<WorkflowJobSkipReasonDependency>;
};

export enum WorkflowJobStatus {
  ActionRequired = 'ACTION_REQUIRED',
  Canceled = 'CANCELED',
  Failure = 'FAILURE',
  InProgress = 'IN_PROGRESS',
  New = 'NEW',
  PendingCancel = 'PENDING_CANCEL',
  Skipped = 'SKIPPED',
  Success = 'SUCCESS'
}

export enum WorkflowJobType {
  Agent = 'AGENT',
  Appdrop = 'APPDROP',
  AppleDeviceRegistrationRequest = 'APPLE_DEVICE_REGISTRATION_REQUEST',
  BranchDelete = 'BRANCH_DELETE',
  Build = 'BUILD',
  Custom = 'CUSTOM',
  Deploy = 'DEPLOY',
  Doc = 'DOC',
  Email = 'EMAIL',
  Fingerprint = 'FINGERPRINT',
  GetBuild = 'GET_BUILD',
  GithubComment = 'GITHUB_COMMENT',
  GithubPullRequest = 'GITHUB_PULL_REQUEST',
  MaestroCloud = 'MAESTRO_CLOUD',
  MaestroTest = 'MAESTRO_TEST',
  Repack = 'REPACK',
  RequireApproval = 'REQUIRE_APPROVAL',
  Slack = 'SLACK',
  Submission = 'SUBMISSION',
  Testflight = 'TESTFLIGHT',
  Update = 'UPDATE',
  UpdateRollout = 'UPDATE_ROLLOUT',
  WorkflowCall = 'WORKFLOW_CALL'
}

export type WorkflowProjectSourceInput = {
  easJsonBucketKey?: InputMaybe<Scalars['String']['input']>;
  packageJsonBucketKey?: InputMaybe<Scalars['String']['input']>;
  projectArchiveBucketKey: Scalars['String']['input'];
  projectRootDirectory?: InputMaybe<Scalars['String']['input']>;
  type: WorkflowProjectSourceType;
};

export enum WorkflowProjectSourceType {
  Gcs = 'GCS'
}

export type WorkflowQuery = {
  __typename?: 'WorkflowQuery';
  /** Look up Workflow by app ID and file name */
  byAppIdAndFileName: Workflow;
  /** Look up Workflow by ID */
  byId: Workflow;
};


export type WorkflowQuery_ByAppIdAndFileNameArgs = {
  appId: Scalars['ID']['input'];
  fileName: Scalars['String']['input'];
};


export type WorkflowQuery_ByIdArgs = {
  workflowId: Scalars['ID']['input'];
};

export type WorkflowReferencedFileInput = {
  fileName: Scalars['String']['input'];
  yamlConfig: Scalars['String']['input'];
};

export type WorkflowRevision = {
  __typename?: 'WorkflowRevision';
  blobSha: Scalars['String']['output'];
  commitSha?: Maybe<Scalars['String']['output']>;
  createdAt: Scalars['DateTime']['output'];
  id: Scalars['ID']['output'];
  inputs: Array<WorkflowDispatchInput>;
  workflow: Workflow;
  yamlConfig: Scalars['String']['output'];
};

export type WorkflowRevisionEdge = {
  __typename?: 'WorkflowRevisionEdge';
  cursor: Scalars['String']['output'];
  node: WorkflowRevision;
};

export type WorkflowRevisionInput = {
  fileName: Scalars['String']['input'];
  /**
   * Other workflow files of the project that `uses` jobs reference, by bare file name.
   * Required when the workflow has `uses` jobs. Every uploaded file is stored as a
   * revision and pinned on the run, whether or not a job calls it.
   */
  referencedFiles?: InputMaybe<Array<WorkflowReferencedFileInput>>;
  yamlConfig: Scalars['String']['input'];
};

export type WorkflowRevisionMutation = {
  __typename?: 'WorkflowRevisionMutation';
  getOrCreateWorkflowRevisionFromGitRef: WorkflowRevision;
  getWorkflowRevisionsFromGitRef: Array<WorkflowRevision>;
  validateWorkflowYamlConfig: Scalars['Boolean']['output'];
};


export type WorkflowRevisionMutation_GetOrCreateWorkflowRevisionFromGitRefArgs = {
  appId: Scalars['ID']['input'];
  fileName: Scalars['String']['input'];
  gitRef: Scalars['String']['input'];
};


export type WorkflowRevisionMutation_GetWorkflowRevisionsFromGitRefArgs = {
  appId: Scalars['ID']['input'];
  gitRef: Scalars['String']['input'];
};


export type WorkflowRevisionMutation_ValidateWorkflowYamlConfigArgs = {
  appId: Scalars['ID']['input'];
  referencedFiles?: InputMaybe<Array<WorkflowReferencedFileInput>>;
  yamlConfig: Scalars['String']['input'];
};

export type WorkflowRevisionQuery = {
  __typename?: 'WorkflowRevisionQuery';
  byId: WorkflowRevision;
};


export type WorkflowRevisionQuery_ByIdArgs = {
  workflowRevisionId: Scalars['ID']['input'];
};

export type WorkflowRevisionsConnection = {
  __typename?: 'WorkflowRevisionsConnection';
  edges: Array<WorkflowRevisionEdge>;
  pageInfo: PageInfo;
};

export type WorkflowRun = ActivityTimelineProjectActivity & {
  __typename?: 'WorkflowRun';
  activityTimestamp: Scalars['DateTime']['output'];
  actor?: Maybe<Actor>;
  app: App;
  /**
   * The run currently holding the concurrency group this run is waiting for.
   * Null for runs that are not waiting, and briefly null while the group's
   * next run is being promoted.
   */
  blockingWorkflowRun?: Maybe<WorkflowRun>;
  /**
   * Why the server canceled this run. Null for manually canceled runs and for
   * runs canceled before the reason was recorded.
   */
  cancelReason?: Maybe<WorkflowRunCancelReason>;
  createdAt: Scalars['DateTime']['output'];
  /** Rendered run_name template. Null falls back to name. */
  displayTitle?: Maybe<Scalars['String']['output']>;
  durationSeconds?: Maybe<Scalars['Int']['output']>;
  errors: Array<WorkflowRunError>;
  finalizedAt?: Maybe<Scalars['DateTime']['output']>;
  gitCommitHash?: Maybe<Scalars['String']['output']>;
  gitCommitMessage?: Maybe<Scalars['String']['output']>;
  githubRepository?: Maybe<GitHubRepository>;
  id: Scalars['ID']['output'];
  inputs?: Maybe<Scalars['JSONObject']['output']>;
  jobs: Array<WorkflowJob>;
  /** Snapshot of the workflow's name at run creation. */
  name: Scalars['String']['output'];
  /**
   * The WORKFLOW_CALL job of another run that started this run. Null for runs started by
   * a trigger, a manual dispatch or a retry. Called runs are omitted from run lists.
   */
  parentWorkflowJob?: Maybe<WorkflowJob>;
  pullRequestNumber?: Maybe<Scalars['Int']['output']>;
  requestedGitRef?: Maybe<Scalars['String']['output']>;
  retriedWorkflowRun?: Maybe<WorkflowRun>;
  retries: Array<WorkflowRun>;
  sourceExpiresAt?: Maybe<Scalars['DateTime']['output']>;
  sshSettings?: Maybe<WorkflowRunSshSettings>;
  status: WorkflowRunStatus;
  triggerEventType: WorkflowRunTriggerEventType;
  triggeringLabelName?: Maybe<Scalars['String']['output']>;
  triggeringObserveError?: Maybe<WorkflowRunObserveError>;
  triggeringSchedule?: Maybe<Scalars['String']['output']>;
  updatedAt: Scalars['DateTime']['output'];
  workflow: Workflow;
  workflowRevision?: Maybe<WorkflowRevision>;
};

export type WorkflowRunCancelReason = WorkflowRunCancelReasonConcurrencyGroup | WorkflowRunCancelReasonConcurrencyGroupQueueFull | WorkflowRunCancelReasonConcurrencyGroupReplaced | WorkflowRunCancelReasonWorkflowCall;

export type WorkflowRunCancelReasonConcurrencyGroup = {
  __typename?: 'WorkflowRunCancelReasonConcurrencyGroup';
  /**
   * The newer run in the same concurrency group whose creation canceled this run.
   * Null if that run no longer exists.
   */
  cancelingWorkflowRun?: Maybe<WorkflowRun>;
};

export type WorkflowRunCancelReasonConcurrencyGroupQueueFull = {
  __typename?: 'WorkflowRunCancelReasonConcurrencyGroupQueueFull';
  /**
   * The waiting-run capacity the concurrency group's queue was at when this
   * run arrived.
   */
  maximumWaitingRuns: Scalars['Int']['output'];
};

export type WorkflowRunCancelReasonConcurrencyGroupReplaced = {
  __typename?: 'WorkflowRunCancelReasonConcurrencyGroupReplaced';
  /**
   * The newer run that took this run's place in the concurrency group's waiting
   * slot. Null if that run no longer exists.
   */
  replacingWorkflowRun?: Maybe<WorkflowRun>;
};

export type WorkflowRunCancelReasonWorkflowCall = {
  __typename?: 'WorkflowRunCancelReasonWorkflowCall';
  /**
   * The run that called this run through workflow_call and whose cancellation
   * canceled this run. Null if that run no longer exists.
   */
  parentWorkflowRun?: Maybe<WorkflowRun>;
};

export type WorkflowRunEdge = {
  __typename?: 'WorkflowRunEdge';
  cursor: Scalars['String']['output'];
  node: WorkflowRun;
};

export type WorkflowRunError = {
  __typename?: 'WorkflowRunError';
  message: Scalars['String']['output'];
  title?: Maybe<Scalars['String']['output']>;
};

export type WorkflowRunFilterInput = {
  requestedGitRef?: InputMaybe<Scalars['String']['input']>;
  status?: InputMaybe<WorkflowRunStatus>;
  timeRange?: InputMaybe<WorkflowRunTimeRangeInput>;
};

export type WorkflowRunGitBranchFilterInput = {
  searchTerm?: InputMaybe<Scalars['String']['input']>;
};

/**
 * Git metadata for a run started from an uploaded project. The commit must exist in the
 * project's linked GitHub repository. The run records the branch and commit but is not
 * linked to the repository.
 */
export type WorkflowRunGitInput = {
  /** Branch name such as "main". Stored as refs/heads/<branch>. Fully qualified refs are rejected. */
  branch: Scalars['String']['input'];
  /** Full commit SHA. The commit message is read from GitHub. */
  commitHash: Scalars['String']['input'];
};

export type WorkflowRunInput = {
  git?: InputMaybe<WorkflowRunGitInput>;
  inputs?: InputMaybe<Scalars['JSONObject']['input']>;
  projectSource: WorkflowProjectSourceInput;
  ssh?: InputMaybe<WorkflowRunSshInput>;
};

export type WorkflowRunMutation = {
  __typename?: 'WorkflowRunMutation';
  cancelWorkflowRun: WorkflowRun;
  createExpoGoRepackWorkflowRun: WorkflowRun;
  createWorkflowRun: WorkflowRun;
  createWorkflowRunFromGitRef: WorkflowRun;
  retryWorkflowRun: WorkflowRun;
};


export type WorkflowRunMutation_CancelWorkflowRunArgs = {
  workflowRunId: Scalars['ID']['input'];
};


export type WorkflowRunMutation_CreateExpoGoRepackWorkflowRunArgs = {
  appId: Scalars['ID']['input'];
  projectSource: WorkflowProjectSourceInput;
  sdkVersion?: InputMaybe<Scalars['String']['input']>;
};


export type WorkflowRunMutation_CreateWorkflowRunArgs = {
  appId: Scalars['ID']['input'];
  workflowRevisionInput: WorkflowRevisionInput;
  workflowRunInput: WorkflowRunInput;
};


export type WorkflowRunMutation_CreateWorkflowRunFromGitRefArgs = {
  gitRef: Scalars['String']['input'];
  inputs?: InputMaybe<Scalars['JSONObject']['input']>;
  ssh?: InputMaybe<WorkflowRunSshInput>;
  workflowRevisionId: Scalars['ID']['input'];
};


export type WorkflowRunMutation_RetryWorkflowRunArgs = {
  fromFailedJobs?: InputMaybe<Scalars['Boolean']['input']>;
  ssh?: InputMaybe<WorkflowRunSshInput>;
  workflowRunId: Scalars['ID']['input'];
};

export type WorkflowRunObserveError = {
  __typename?: 'WorkflowRunObserveError';
  environment?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
};

export type WorkflowRunQuery = {
  __typename?: 'WorkflowRunQuery';
  byId: WorkflowRun;
};


export type WorkflowRunQuery_ByIdArgs = {
  workflowRunId: Scalars['ID']['input'];
};

/**
 * Enables ssh on the run's VM jobs. Presence turns ssh on; idleTimeoutSeconds is optional,
 * defaults server-side, and is validated against a supported range.
 */
export type WorkflowRunSshInput = {
  idleTimeoutSeconds?: InputMaybe<Scalars['Int']['input']>;
};

export type WorkflowRunSshSettings = {
  __typename?: 'WorkflowRunSshSettings';
  idleTimeoutSeconds: Scalars['Int']['output'];
};

export enum WorkflowRunStatus {
  ActionRequired = 'ACTION_REQUIRED',
  Canceled = 'CANCELED',
  Failure = 'FAILURE',
  InProgress = 'IN_PROGRESS',
  New = 'NEW',
  Success = 'SUCCESS',
  Waiting = 'WAITING'
}

export type WorkflowRunTimeRangeInput = {
  earliest?: InputMaybe<Scalars['DateTime']['input']>;
  latest?: InputMaybe<Scalars['DateTime']['input']>;
};

export enum WorkflowRunTriggerEventType {
  AppStoreConnectAppVersionStateChanged = 'APP_STORE_CONNECT_APP_VERSION_STATE_CHANGED',
  AppStoreConnectBetaFeedbackSubmitted = 'APP_STORE_CONNECT_BETA_FEEDBACK_SUBMITTED',
  AppStoreConnectBuildUploadStateChanged = 'APP_STORE_CONNECT_BUILD_UPLOAD_STATE_CHANGED',
  AppStoreConnectExternalBetaStateChanged = 'APP_STORE_CONNECT_EXTERNAL_BETA_STATE_CHANGED',
  EasSubmit = 'EAS_SUBMIT',
  ExpoLaunch = 'EXPO_LAUNCH',
  GithubIssueCommentCreated = 'GITHUB_ISSUE_COMMENT_CREATED',
  GithubIssueCommentDeleted = 'GITHUB_ISSUE_COMMENT_DELETED',
  GithubIssueCommentEdited = 'GITHUB_ISSUE_COMMENT_EDITED',
  GithubPullRequestBaseRefChanged = 'GITHUB_PULL_REQUEST_BASE_REF_CHANGED',
  GithubPullRequestCommentCreated = 'GITHUB_PULL_REQUEST_COMMENT_CREATED',
  GithubPullRequestCommentDeleted = 'GITHUB_PULL_REQUEST_COMMENT_DELETED',
  GithubPullRequestCommentEdited = 'GITHUB_PULL_REQUEST_COMMENT_EDITED',
  GithubPullRequestEdited = 'GITHUB_PULL_REQUEST_EDITED',
  GithubPullRequestLabeled = 'GITHUB_PULL_REQUEST_LABELED',
  GithubPullRequestOpened = 'GITHUB_PULL_REQUEST_OPENED',
  GithubPullRequestReadyForReview = 'GITHUB_PULL_REQUEST_READY_FOR_REVIEW',
  GithubPullRequestReopened = 'GITHUB_PULL_REQUEST_REOPENED',
  GithubPullRequestSynchronize = 'GITHUB_PULL_REQUEST_SYNCHRONIZE',
  GithubPush = 'GITHUB_PUSH',
  GithubRefDelete = 'GITHUB_REF_DELETE',
  Manual = 'MANUAL',
  ObserveErrorOccurrence = 'OBSERVE_ERROR_OCCURRENCE',
  ObserveNewError = 'OBSERVE_NEW_ERROR',
  RepackExpoGo = 'REPACK_EXPO_GO',
  Schedule = 'SCHEDULE',
  SentryIssueArchived = 'SENTRY_ISSUE_ARCHIVED',
  SentryIssueAssigned = 'SENTRY_ISSUE_ASSIGNED',
  SentryIssueCreated = 'SENTRY_ISSUE_CREATED',
  SentryIssueResolved = 'SENTRY_ISSUE_RESOLVED',
  SentryIssueUnresolved = 'SENTRY_ISSUE_UNRESOLVED'
}

export type WorkflowRunsConnection = {
  __typename?: 'WorkflowRunsConnection';
  edges: Array<WorkflowRunEdge>;
  pageInfo: PageInfo;
};

export enum WorkflowsInsightsExportFormat {
  Csv = 'CSV',
  Ndjson = 'NDJSON'
}

export type WorkflowsInsightsExportInput = {
  appId: Scalars['ID']['input'];
  filters?: InputMaybe<WorkflowsInsightsFiltersInput>;
  format: WorkflowsInsightsExportFormat;
  timespan: WorkflowsInsightsTimespanInput;
};

export type WorkflowsInsightsFiltersInput = {
  gitRefRequested?: InputMaybe<Array<Scalars['String']['input']>>;
  statuses?: InputMaybe<Array<WorkflowRunStatus>>;
  triggerEventTypes?: InputMaybe<Array<WorkflowRunTriggerEventType>>;
  workflowIds?: InputMaybe<Array<Scalars['ID']['input']>>;
};

export type WorkflowsInsightsMetric = {
  __typename?: 'WorkflowsInsightsMetric';
  currentValue: Scalars['Float']['output'];
  previousValue: Scalars['Float']['output'];
};

export type WorkflowsInsightsMutation = {
  __typename?: 'WorkflowsInsightsMutation';
  exportWorkflowRuns: BackgroundJobReceipt;
};


export type WorkflowsInsightsMutation_ExportWorkflowRunsArgs = {
  input: WorkflowsInsightsExportInput;
};

/**
 * Same shape as WorkflowsInsightsMetric but nullable on both sides. Null means the window had
 * no qualifying run, which is different from 0.
 */
export type WorkflowsInsightsNullableMetric = {
  __typename?: 'WorkflowsInsightsNullableMetric';
  currentValue?: Maybe<Scalars['Float']['output']>;
  previousValue?: Maybe<Scalars['Float']['output']>;
};

export type WorkflowsInsightsOverviewMetrics = {
  __typename?: 'WorkflowsInsightsOverviewMetrics';
  activeWorkflows: WorkflowsInsightsMetric;
  /**
   * Mean milliseconds from run creation to finalization, the same duration the run page shows,
   * so queue and approval wait count. Canceled runs are excluded.
   */
  avgDurationMs: WorkflowsInsightsNullableMetric;
  canceledRuns: WorkflowsInsightsMetric;
  failedRuns: WorkflowsInsightsMetric;
  /** Approximate 75th percentile of the same duration, excluding canceled runs. */
  p75DurationMs: WorkflowsInsightsNullableMetric;
  successfulRuns: WorkflowsInsightsMetric;
  totalRuns: WorkflowsInsightsMetric;
};

export type WorkflowsInsightsRunsOverTimeData = {
  __typename?: 'WorkflowsInsightsRunsOverTimeData';
  lineChart: LineChartData;
};

export enum WorkflowsInsightsRunsOverTimeGranularity {
  Day = 'DAY',
  Hour = 'HOUR',
  Minute = 'MINUTE'
}

export type WorkflowsInsightsTimespanInput = {
  end: Scalars['DateTime']['input'];
  start: Scalars['DateTime']['input'];
};

export type WorkflowsInsightsWorkflowConnection = {
  __typename?: 'WorkflowsInsightsWorkflowConnection';
  edges: Array<WorkflowsInsightsWorkflowEdge>;
  pageInfo: PageInfo;
};

export type WorkflowsInsightsWorkflowEdge = {
  __typename?: 'WorkflowsInsightsWorkflowEdge';
  cursor: Scalars['String']['output'];
  node: WorkflowsInsightsWorkflowNode;
};

export type WorkflowsInsightsWorkflowMetrics = {
  __typename?: 'WorkflowsInsightsWorkflowMetrics';
  canceledRuns: WorkflowsInsightsMetric;
  failedRuns: WorkflowsInsightsMetric;
  lastRunAt?: Maybe<Scalars['DateTime']['output']>;
  successfulRuns: WorkflowsInsightsMetric;
  totalRuns: WorkflowsInsightsMetric;
};

export type WorkflowsInsightsWorkflowNode = {
  __typename?: 'WorkflowsInsightsWorkflowNode';
  avgDurationMs?: Maybe<Scalars['Float']['output']>;
  canceledRuns: Scalars['Int']['output'];
  failedRuns: Scalars['Int']['output'];
  lastRunAt: Scalars['DateTime']['output'];
  name: Scalars['String']['output'];
  p75DurationMs?: Maybe<Scalars['Float']['output']>;
  successfulRuns: Scalars['Int']['output'];
  totalRuns: Scalars['Int']['output'];
  workflowId: Scalars['ID']['output'];
};

export type DeleteAndroidAppBuildCredentialsResult = {
  __typename?: 'deleteAndroidAppBuildCredentialsResult';
  id: Scalars['ID']['output'];
};

export type DeleteAndroidFcmResult = {
  __typename?: 'deleteAndroidFcmResult';
  id: Scalars['ID']['output'];
};

export type DeleteAppStoreConnectApiKeyResult = {
  __typename?: 'deleteAppStoreConnectApiKeyResult';
  id: Scalars['ID']['output'];
};

export type DeleteApplePushKeyResult = {
  __typename?: 'deleteApplePushKeyResult';
  id: Scalars['ID']['output'];
};

export type ScheduleBranchDeletionMutationVariables = Exact<{
  branchId: Scalars['ID']['input'];
}>;


export type ScheduleBranchDeletionMutation = { __typename?: 'RootMutation', updateBranch: { __typename?: 'UpdateBranchMutation', scheduleUpdateBranchDeletion: { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any } } };

export type CreateUpdateBranchForAppMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  name: Scalars['String']['input'];
}>;


export type CreateUpdateBranchForAppMutation = { __typename?: 'RootMutation', updateBranch: { __typename?: 'UpdateBranchMutation', createUpdateBranchForApp: { __typename?: 'UpdateBranch', id: string, name: string } } };

export type ScheduleChannelDeletionMutationVariables = Exact<{
  channelId: Scalars['ID']['input'];
}>;


export type ScheduleChannelDeletionMutation = { __typename?: 'RootMutation', updateChannel: { __typename?: 'UpdateChannelMutation', scheduleUpdateChannelDeletion: { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any } } };

export type ProtectUpdateChannelMutationVariables = Exact<{
  channelId: Scalars['ID']['input'];
}>;


export type ProtectUpdateChannelMutation = { __typename?: 'RootMutation', updateChannel: { __typename?: 'UpdateChannelMutation', protectUpdateChannel: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } } };

export type UnprotectUpdateChannelMutationVariables = Exact<{
  channelId: Scalars['ID']['input'];
}>;


export type UnprotectUpdateChannelMutation = { __typename?: 'RootMutation', updateChannel: { __typename?: 'UpdateChannelMutation', unprotectUpdateChannel: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } } };

export type CreateUpdateChannelOnAppMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  name: Scalars['String']['input'];
  branchMapping: Scalars['String']['input'];
}>;


export type CreateUpdateChannelOnAppMutation = { __typename?: 'RootMutation', updateChannel: { __typename?: 'UpdateChannelMutation', createUpdateChannelForApp: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } } };

export type GetBranchInfoQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  name: Scalars['String']['input'];
}>;


export type GetBranchInfoQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateBranchByName?: { __typename?: 'UpdateBranch', id: string, name: string } | null } } };

export type EditUpdateBranchMutationVariables = Exact<{
  input: EditUpdateBranchInput;
}>;


export type EditUpdateBranchMutation = { __typename?: 'RootMutation', updateBranch: { __typename?: 'UpdateBranchMutation', editUpdateBranch: { __typename?: 'UpdateBranch', id: string, name: string } } };

export type CancelBuildMutationVariables = Exact<{
  buildId: Scalars['ID']['input'];
}>;


export type CancelBuildMutation = { __typename?: 'RootMutation', build: { __typename?: 'BuildMutation', cancelBuild: { __typename?: 'Build', id: string, status: BuildStatus } } };

export type DeleteBuildMutationVariables = Exact<{
  buildId: Scalars['ID']['input'];
}>;


export type DeleteBuildMutation = { __typename?: 'RootMutation', build: { __typename?: 'BuildMutation', deleteBuild: { __typename?: 'Build', id: string } } };

export type UpdateChannelBranchMappingMutationVariables = Exact<{
  channelId: Scalars['ID']['input'];
  branchMapping: Scalars['String']['input'];
}>;


export type UpdateChannelBranchMappingMutation = { __typename?: 'RootMutation', updateChannel: { __typename?: 'UpdateChannelMutation', editUpdateChannel: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } } };

export type PauseUpdateChannelMutationVariables = Exact<{
  channelId: Scalars['ID']['input'];
}>;


export type PauseUpdateChannelMutation = { __typename?: 'RootMutation', updateChannel: { __typename?: 'UpdateChannelMutation', pauseUpdateChannel: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } } };

export type ResumeUpdateChannelMutationVariables = Exact<{
  channelId: Scalars['ID']['input'];
}>;


export type ResumeUpdateChannelMutation = { __typename?: 'RootMutation', updateChannel: { __typename?: 'UpdateChannelMutation', resumeUpdateChannel: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } } };

export type AppInfoQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type AppInfoQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, fullName: string } } };

export type CreateAndroidAppBuildCredentialsMutationVariables = Exact<{
  androidAppBuildCredentialsInput: AndroidAppBuildCredentialsInput;
  androidAppCredentialsId: Scalars['ID']['input'];
}>;


export type CreateAndroidAppBuildCredentialsMutation = { __typename?: 'RootMutation', androidAppBuildCredentials: { __typename?: 'AndroidAppBuildCredentialsMutation', createAndroidAppBuildCredentials: { __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null } } };

export type SetDefaultAndroidAppBuildCredentialsMutationVariables = Exact<{
  androidAppBuildCredentialsId: Scalars['ID']['input'];
  isDefault: Scalars['Boolean']['input'];
}>;


export type SetDefaultAndroidAppBuildCredentialsMutation = { __typename?: 'RootMutation', androidAppBuildCredentials: { __typename?: 'AndroidAppBuildCredentialsMutation', setDefault: { __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null } } };

export type SetKeystoreMutationVariables = Exact<{
  androidAppBuildCredentialsId: Scalars['ID']['input'];
  keystoreId: Scalars['ID']['input'];
}>;


export type SetKeystoreMutation = { __typename?: 'RootMutation', androidAppBuildCredentials: { __typename?: 'AndroidAppBuildCredentialsMutation', setKeystore: { __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null } } };

export type CreateAndroidAppCredentialsMutationVariables = Exact<{
  androidAppCredentialsInput: AndroidAppCredentialsInput;
  appId: Scalars['ID']['input'];
  applicationIdentifier: Scalars['String']['input'];
}>;


export type CreateAndroidAppCredentialsMutation = { __typename?: 'RootMutation', androidAppCredentials: { __typename?: 'AndroidAppCredentialsMutation', createAndroidAppCredentials: { __typename?: 'AndroidAppCredentials', id: string, applicationIdentifier?: string | null, isLegacy: boolean, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, androidFcm?: { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
          | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
          | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
         } | null, googleServiceAccountKeyForFcmV1?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, googleServiceAccountKeyForSubmissions?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, androidAppBuildCredentialsList: Array<{ __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null }> } } };

export type SetFcmMutationVariables = Exact<{
  androidAppCredentialsId: Scalars['ID']['input'];
  fcmId: Scalars['ID']['input'];
}>;


export type SetFcmMutation = { __typename?: 'RootMutation', androidAppCredentials: { __typename?: 'AndroidAppCredentialsMutation', setFcm: { __typename?: 'AndroidAppCredentials', id: string, applicationIdentifier?: string | null, isLegacy: boolean, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, androidFcm?: { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
          | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
          | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
         } | null, googleServiceAccountKeyForFcmV1?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, googleServiceAccountKeyForSubmissions?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, androidAppBuildCredentialsList: Array<{ __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null }> } } };

export type SetGoogleServiceAccountKeyForSubmissionsMutationVariables = Exact<{
  androidAppCredentialsId: Scalars['ID']['input'];
  googleServiceAccountKeyId: Scalars['ID']['input'];
}>;


export type SetGoogleServiceAccountKeyForSubmissionsMutation = { __typename?: 'RootMutation', androidAppCredentials: { __typename?: 'AndroidAppCredentialsMutation', setGoogleServiceAccountKeyForSubmissions: { __typename?: 'AndroidAppCredentials', id: string, applicationIdentifier?: string | null, isLegacy: boolean, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, androidFcm?: { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
          | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
          | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
         } | null, googleServiceAccountKeyForFcmV1?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, googleServiceAccountKeyForSubmissions?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, androidAppBuildCredentialsList: Array<{ __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null }> } } };

export type SetGoogleServiceAccountKeyForFcmV1MutationVariables = Exact<{
  androidAppCredentialsId: Scalars['ID']['input'];
  googleServiceAccountKeyId: Scalars['ID']['input'];
}>;


export type SetGoogleServiceAccountKeyForFcmV1Mutation = { __typename?: 'RootMutation', androidAppCredentials: { __typename?: 'AndroidAppCredentialsMutation', setGoogleServiceAccountKeyForFcmV1: { __typename?: 'AndroidAppCredentials', id: string, applicationIdentifier?: string | null, isLegacy: boolean, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, androidFcm?: { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
          | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
          | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
         } | null, googleServiceAccountKeyForFcmV1?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, googleServiceAccountKeyForSubmissions?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, androidAppBuildCredentialsList: Array<{ __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null }> } } };

export type CreateAndroidFcmMutationVariables = Exact<{
  androidFcmInput: AndroidFcmInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateAndroidFcmMutation = { __typename?: 'RootMutation', androidFcm: { __typename?: 'AndroidFcmMutation', createAndroidFcm: { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
        | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
        | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
       } } };

export type DeleteAndroidFcmMutationVariables = Exact<{
  androidFcmId: Scalars['ID']['input'];
}>;


export type DeleteAndroidFcmMutation = { __typename?: 'RootMutation', androidFcm: { __typename?: 'AndroidFcmMutation', deleteAndroidFcm: { __typename?: 'deleteAndroidFcmResult', id: string } } };

export type CreateAndroidKeystoreMutationVariables = Exact<{
  androidKeystoreInput: AndroidKeystoreInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateAndroidKeystoreMutation = { __typename?: 'RootMutation', androidKeystore: { __typename?: 'AndroidKeystoreMutation', createAndroidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null } };

export type DeleteAndroidKeystoreMutationVariables = Exact<{
  androidKeystoreId: Scalars['ID']['input'];
}>;


export type DeleteAndroidKeystoreMutation = { __typename?: 'RootMutation', androidKeystore: { __typename?: 'AndroidKeystoreMutation', deleteAndroidKeystore: { __typename?: 'DeleteAndroidKeystoreResult', id: string } } };

export type CreateGoogleServiceAccountKeyMutationVariables = Exact<{
  googleServiceAccountKeyInput: GoogleServiceAccountKeyInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateGoogleServiceAccountKeyMutation = { __typename?: 'RootMutation', googleServiceAccountKey: { __typename?: 'GoogleServiceAccountKeyMutation', createGoogleServiceAccountKey: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } } };

export type DeleteGoogleServiceAccountKeyMutationVariables = Exact<{
  googleServiceAccountKeyId: Scalars['ID']['input'];
}>;


export type DeleteGoogleServiceAccountKeyMutation = { __typename?: 'RootMutation', googleServiceAccountKey: { __typename?: 'GoogleServiceAccountKeyMutation', deleteGoogleServiceAccountKey: { __typename?: 'DeleteGoogleServiceAccountKeyResult', id: string } } };

export type CommonAndroidAppCredentialsWithBuildCredentialsByApplicationIdentifierQueryVariables = Exact<{
  projectFullName: Scalars['String']['input'];
  applicationIdentifier?: InputMaybe<Scalars['String']['input']>;
  legacyOnly?: InputMaybe<Scalars['Boolean']['input']>;
}>;


export type CommonAndroidAppCredentialsWithBuildCredentialsByApplicationIdentifierQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byFullName: { __typename?: 'App', id: string, androidAppCredentials: Array<{ __typename?: 'AndroidAppCredentials', id: string, applicationIdentifier?: string | null, isLegacy: boolean, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
              | { __typename?: 'SSOUser', id: string, username: string }
              | { __typename?: 'User', id: string, username: string }
             | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, androidFcm?: { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
            | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
            | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
           } | null, googleServiceAccountKeyForFcmV1?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, googleServiceAccountKeyForSubmissions?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, androidAppBuildCredentialsList: Array<{ __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null }> }> } } };

export type GoogleServiceAccountKeysPaginatedByAccountQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
}>;


export type GoogleServiceAccountKeysPaginatedByAccountQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, googleServiceAccountKeysPaginated: { __typename?: 'AccountGoogleServiceAccountKeysConnection', edges: Array<{ __typename?: 'AccountGoogleServiceAccountKeysEdge', cursor: string, node: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type CreateAppStoreConnectApiKeyMutationVariables = Exact<{
  appStoreConnectApiKeyInput: AppStoreConnectApiKeyInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateAppStoreConnectApiKeyMutation = { __typename?: 'RootMutation', appStoreConnectApiKey: { __typename?: 'AppStoreConnectApiKeyMutation', createAppStoreConnectApiKey: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } } };

export type DeleteAppStoreConnectApiKeyMutationVariables = Exact<{
  appStoreConnectApiKeyId: Scalars['ID']['input'];
}>;


export type DeleteAppStoreConnectApiKeyMutation = { __typename?: 'RootMutation', appStoreConnectApiKey: { __typename?: 'AppStoreConnectApiKeyMutation', deleteAppStoreConnectApiKey: { __typename?: 'deleteAppStoreConnectApiKeyResult', id: string } } };

export type CreateAppleAppIdentifierMutationVariables = Exact<{
  appleAppIdentifierInput: AppleAppIdentifierInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateAppleAppIdentifierMutation = { __typename?: 'RootMutation', appleAppIdentifier: { __typename?: 'AppleAppIdentifierMutation', createAppleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } } };

export type CreateAppleDeviceMutationVariables = Exact<{
  appleDeviceInput: AppleDeviceInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateAppleDeviceMutation = { __typename?: 'RootMutation', appleDevice: { __typename?: 'AppleDeviceMutation', createAppleDevice: { __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any } } };

export type DeleteAppleDeviceMutationVariables = Exact<{
  deviceId: Scalars['ID']['input'];
}>;


export type DeleteAppleDeviceMutation = { __typename?: 'RootMutation', appleDevice: { __typename?: 'AppleDeviceMutation', deleteAppleDevice: { __typename?: 'DeleteAppleDeviceResult', id: string } } };

export type UpdateAppleDeviceMutationVariables = Exact<{
  id: Scalars['ID']['input'];
  appleDeviceUpdateInput: AppleDeviceUpdateInput;
}>;


export type UpdateAppleDeviceMutation = { __typename?: 'RootMutation', appleDevice: { __typename?: 'AppleDeviceMutation', updateAppleDevice: { __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any } } };

export type CreateAppleDeviceRegistrationRequestMutationVariables = Exact<{
  appleTeamId: Scalars['ID']['input'];
  accountId: Scalars['ID']['input'];
}>;


export type CreateAppleDeviceRegistrationRequestMutation = { __typename?: 'RootMutation', appleDeviceRegistrationRequest: { __typename?: 'AppleDeviceRegistrationRequestMutation', createAppleDeviceRegistrationRequest: { __typename?: 'AppleDeviceRegistrationRequest', id: string } } };

export type CreateAppleDistributionCertificateMutationVariables = Exact<{
  appleDistributionCertificateInput: AppleDistributionCertificateInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateAppleDistributionCertificateMutation = { __typename?: 'RootMutation', appleDistributionCertificate: { __typename?: 'AppleDistributionCertificateMutation', createAppleDistributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                | { __typename?: 'SSOUser', id: string, username: string }
                | { __typename?: 'User', id: string, username: string }
               | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null } };

export type DeleteAppleDistributionCertificateMutationVariables = Exact<{
  appleDistributionCertificateId: Scalars['ID']['input'];
}>;


export type DeleteAppleDistributionCertificateMutation = { __typename?: 'RootMutation', appleDistributionCertificate: { __typename?: 'AppleDistributionCertificateMutation', deleteAppleDistributionCertificate: { __typename?: 'DeleteAppleDistributionCertificateResult', id: string } } };

export type CreateAppleProvisioningProfileMutationVariables = Exact<{
  appleProvisioningProfileInput: AppleProvisioningProfileInput;
  accountId: Scalars['ID']['input'];
  appleAppIdentifierId: Scalars['ID']['input'];
}>;


export type CreateAppleProvisioningProfileMutation = { __typename?: 'RootMutation', appleProvisioningProfile: { __typename?: 'AppleProvisioningProfileMutation', createAppleProvisioningProfile: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } } };

export type UpdateAppleProvisioningProfileMutationVariables = Exact<{
  appleProvisioningProfileId: Scalars['ID']['input'];
  appleProvisioningProfileInput: AppleProvisioningProfileInput;
}>;


export type UpdateAppleProvisioningProfileMutation = { __typename?: 'RootMutation', appleProvisioningProfile: { __typename?: 'AppleProvisioningProfileMutation', updateAppleProvisioningProfile: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } } };

export type DeleteAppleProvisioningProfilesMutationVariables = Exact<{
  appleProvisioningProfileIds: Array<Scalars['ID']['input']> | Scalars['ID']['input'];
}>;


export type DeleteAppleProvisioningProfilesMutation = { __typename?: 'RootMutation', appleProvisioningProfile: { __typename?: 'AppleProvisioningProfileMutation', deleteAppleProvisioningProfiles: Array<{ __typename?: 'DeleteAppleProvisioningProfileResult', id: string }> } };

export type CreateApplePushKeyMutationVariables = Exact<{
  applePushKeyInput: ApplePushKeyInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateApplePushKeyMutation = { __typename?: 'RootMutation', applePushKey: { __typename?: 'ApplePushKeyMutation', createApplePushKey: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
              | { __typename?: 'SSOUser', id: string, username: string }
              | { __typename?: 'User', id: string, username: string }
             | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } } };

export type DeleteApplePushKeyMutationVariables = Exact<{
  applePushKeyId: Scalars['ID']['input'];
}>;


export type DeleteApplePushKeyMutation = { __typename?: 'RootMutation', applePushKey: { __typename?: 'ApplePushKeyMutation', deleteApplePushKey: { __typename?: 'deleteApplePushKeyResult', id: string } } };

export type CreateAppleTeamMutationVariables = Exact<{
  appleTeamInput: AppleTeamInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateAppleTeamMutation = { __typename?: 'RootMutation', appleTeam: { __typename?: 'AppleTeamMutation', createAppleTeam: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } } };

export type UpdateAppleTeamMutationVariables = Exact<{
  appleTeamInput: AppleTeamUpdateInput;
  appleTeamEntityId: Scalars['ID']['input'];
}>;


export type UpdateAppleTeamMutation = { __typename?: 'RootMutation', appleTeam: { __typename?: 'AppleTeamMutation', updateAppleTeam: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } } };

export type CreateIosAppBuildCredentialsMutationVariables = Exact<{
  iosAppBuildCredentialsInput: IosAppBuildCredentialsInput;
  iosAppCredentialsId: Scalars['ID']['input'];
}>;


export type CreateIosAppBuildCredentialsMutation = { __typename?: 'RootMutation', iosAppBuildCredentials: { __typename?: 'IosAppBuildCredentialsMutation', createIosAppBuildCredentials: { __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                  | { __typename?: 'SSOUser', id: string, username: string }
                  | { __typename?: 'User', id: string, username: string }
                 | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null } } };

export type SetDistributionCertificateMutationVariables = Exact<{
  iosAppBuildCredentialsId: Scalars['ID']['input'];
  distributionCertificateId: Scalars['ID']['input'];
}>;


export type SetDistributionCertificateMutation = { __typename?: 'RootMutation', iosAppBuildCredentials: { __typename?: 'IosAppBuildCredentialsMutation', setDistributionCertificate: { __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                  | { __typename?: 'SSOUser', id: string, username: string }
                  | { __typename?: 'User', id: string, username: string }
                 | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null } } };

export type SetProvisioningProfileMutationVariables = Exact<{
  iosAppBuildCredentialsId: Scalars['ID']['input'];
  provisioningProfileId: Scalars['ID']['input'];
}>;


export type SetProvisioningProfileMutation = { __typename?: 'RootMutation', iosAppBuildCredentials: { __typename?: 'IosAppBuildCredentialsMutation', setProvisioningProfile: { __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                  | { __typename?: 'SSOUser', id: string, username: string }
                  | { __typename?: 'User', id: string, username: string }
                 | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null } } };

export type CreateIosAppCredentialsMutationVariables = Exact<{
  iosAppCredentialsInput: IosAppCredentialsInput;
  appId: Scalars['ID']['input'];
  appleAppIdentifierId: Scalars['ID']['input'];
}>;


export type CreateIosAppCredentialsMutation = { __typename?: 'RootMutation', iosAppCredentials: { __typename?: 'IosAppCredentialsMutation', createIosAppCredentials: { __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                    | { __typename?: 'SSOUser', id: string, username: string }
                    | { __typename?: 'User', id: string, username: string }
                   | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null }>, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }, pushKey?: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                | { __typename?: 'SSOUser', id: string, username: string }
                | { __typename?: 'User', id: string, username: string }
               | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } | null, appStoreConnectApiKeyForSubmissions?: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } | null } } };

export type SetPushKeyMutationVariables = Exact<{
  iosAppCredentialsId: Scalars['ID']['input'];
  pushKeyId: Scalars['ID']['input'];
}>;


export type SetPushKeyMutation = { __typename?: 'RootMutation', iosAppCredentials: { __typename?: 'IosAppCredentialsMutation', setPushKey: { __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                    | { __typename?: 'SSOUser', id: string, username: string }
                    | { __typename?: 'User', id: string, username: string }
                   | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null }>, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }, pushKey?: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                | { __typename?: 'SSOUser', id: string, username: string }
                | { __typename?: 'User', id: string, username: string }
               | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } | null, appStoreConnectApiKeyForSubmissions?: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } | null } } };

export type SetAppStoreConnectApiKeyForSubmissionsMutationVariables = Exact<{
  iosAppCredentialsId: Scalars['ID']['input'];
  ascApiKeyId: Scalars['ID']['input'];
}>;


export type SetAppStoreConnectApiKeyForSubmissionsMutation = { __typename?: 'RootMutation', iosAppCredentials: { __typename?: 'IosAppCredentialsMutation', setAppStoreConnectApiKeyForSubmissions: { __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                    | { __typename?: 'SSOUser', id: string, username: string }
                    | { __typename?: 'User', id: string, username: string }
                   | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null }>, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }, pushKey?: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                | { __typename?: 'SSOUser', id: string, username: string }
                | { __typename?: 'User', id: string, username: string }
               | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } | null, appStoreConnectApiKeyForSubmissions?: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } | null } } };

export type AppStoreConnectApiKeysPaginatedByAccountQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
}>;


export type AppStoreConnectApiKeysPaginatedByAccountQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, appStoreConnectApiKeysPaginated: { __typename?: 'AccountAppStoreConnectApiKeysConnection', edges: Array<{ __typename?: 'AccountAppStoreConnectApiKeysEdge', cursor: string, node: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type AppleAppIdentifierByBundleIdQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  bundleIdentifier: Scalars['String']['input'];
}>;


export type AppleAppIdentifierByBundleIdQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, appleAppIdentifiers: Array<{ __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }> } } };

export type AppleDevicesByTeamIdentifierQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  appleTeamIdentifier: Scalars['String']['input'];
  offset?: InputMaybe<Scalars['Int']['input']>;
  limit?: InputMaybe<Scalars['Int']['input']>;
}>;


export type AppleDevicesByTeamIdentifierQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, appleTeamsPaginated: { __typename?: 'AccountAppleTeamsConnection', edges: Array<{ __typename?: 'AccountAppleTeamsEdge', node: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, deviceClass?: AppleDeviceClass | null, enabled?: boolean | null, model?: string | null, createdAt: any }> } }> } } } };

export type AppleDevicesPaginatedByAccountQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  filter?: InputMaybe<AppleDeviceFilterInput>;
}>;


export type AppleDevicesPaginatedByAccountQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, appleDevicesPaginated: { __typename?: 'AccountAppleDevicesConnection', edges: Array<{ __typename?: 'AccountAppleDevicesEdge', cursor: string, node: { __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any, appleTeam: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type AppleDistributionCertificateByAppQueryVariables = Exact<{
  projectFullName: Scalars['String']['input'];
  appleAppIdentifierId: Scalars['String']['input'];
  iosDistributionType: IosDistributionType;
}>;


export type AppleDistributionCertificateByAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byFullName: { __typename?: 'App', id: string, iosAppCredentials: Array<{ __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                      | { __typename?: 'SSOUser', id: string, username: string }
                      | { __typename?: 'User', id: string, username: string }
                     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null }> }> } } };

export type AppleDistributionCertificatesPaginatedByAccountQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
}>;


export type AppleDistributionCertificatesPaginatedByAccountQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, appleDistributionCertificatesPaginated: { __typename?: 'AccountAppleDistributionCertificatesConnection', edges: Array<{ __typename?: 'AccountAppleDistributionCertificatesEdge', cursor: string, node: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                      | { __typename?: 'SSOUser', id: string, username: string }
                      | { __typename?: 'User', id: string, username: string }
                     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type AppleProvisioningProfilesByAppQueryVariables = Exact<{
  projectFullName: Scalars['String']['input'];
  appleAppIdentifierId: Scalars['String']['input'];
  iosDistributionType: IosDistributionType;
}>;


export type AppleProvisioningProfilesByAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byFullName: { __typename?: 'App', id: string, iosAppCredentials: Array<{ __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }>, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } } | null }> }> } } };

export type ApplePushKeysPaginatedByAccountQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
}>;


export type ApplePushKeysPaginatedByAccountQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, applePushKeysPaginated: { __typename?: 'AccountApplePushKeysConnection', edges: Array<{ __typename?: 'AccountApplePushKeysEdge', cursor: string, node: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                    | { __typename?: 'SSOUser', id: string, username: string }
                    | { __typename?: 'User', id: string, username: string }
                   | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type AppleTeamsPaginatedByAccountQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  filter?: InputMaybe<AppleTeamFilterInput>;
}>;


export type AppleTeamsPaginatedByAccountQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, appleTeamsPaginated: { __typename?: 'AccountAppleTeamsConnection', edges: Array<{ __typename?: 'AccountAppleTeamsEdge', cursor: string, node: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type AppleTeamByIdentifierQueryVariables = Exact<{
  accountId: Scalars['ID']['input'];
  appleTeamIdentifier: Scalars['String']['input'];
}>;


export type AppleTeamByIdentifierQuery = { __typename?: 'RootQuery', appleTeam: { __typename?: 'AppleTeamQuery', byAppleTeamIdentifier?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } };

export type IosAppBuildCredentialsByAppleAppIdentiferAndDistributionQueryVariables = Exact<{
  projectFullName: Scalars['String']['input'];
  appleAppIdentifierId: Scalars['String']['input'];
  iosDistributionType: IosDistributionType;
}>;


export type IosAppBuildCredentialsByAppleAppIdentiferAndDistributionQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byFullName: { __typename?: 'App', id: string, iosAppCredentials: Array<{ __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                      | { __typename?: 'SSOUser', id: string, username: string }
                      | { __typename?: 'User', id: string, username: string }
                     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null }> }> } } };

export type IosAppCredentialsWithBuildCredentialsByAppIdentifierIdQueryVariables = Exact<{
  projectFullName: Scalars['String']['input'];
  appleAppIdentifierId: Scalars['String']['input'];
  iosDistributionType?: InputMaybe<IosDistributionType>;
}>;


export type IosAppCredentialsWithBuildCredentialsByAppIdentifierIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byFullName: { __typename?: 'App', id: string, iosAppCredentials: Array<{ __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                      | { __typename?: 'SSOUser', id: string, username: string }
                      | { __typename?: 'User', id: string, username: string }
                     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null }>, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
              | { __typename?: 'SSOUser', id: string, username: string }
              | { __typename?: 'User', id: string, username: string }
             | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }, pushKey?: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                  | { __typename?: 'SSOUser', id: string, username: string }
                  | { __typename?: 'User', id: string, username: string }
                 | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } | null, appStoreConnectApiKeyForSubmissions?: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } | null }> } } };

export type CommonIosAppCredentialsWithBuildCredentialsByAppIdentifierIdQueryVariables = Exact<{
  projectFullName: Scalars['String']['input'];
  appleAppIdentifierId: Scalars['String']['input'];
}>;


export type CommonIosAppCredentialsWithBuildCredentialsByAppIdentifierIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byFullName: { __typename?: 'App', id: string, iosAppCredentials: Array<{ __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                      | { __typename?: 'SSOUser', id: string, username: string }
                      | { __typename?: 'User', id: string, username: string }
                     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null }>, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
              | { __typename?: 'SSOUser', id: string, username: string }
              | { __typename?: 'User', id: string, username: string }
             | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }, pushKey?: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                  | { __typename?: 'SSOUser', id: string, username: string }
                  | { __typename?: 'User', id: string, username: string }
                 | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } | null, appStoreConnectApiKeyForSubmissions?: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } | null }> } } };

export type CreateAppMutationVariables = Exact<{
  appInput: AppInput;
}>;


export type CreateAppMutation = { __typename?: 'RootMutation', app?: { __typename?: 'AppMutation', createApp: { __typename?: 'App', id: string } } | null };

export type ScheduleAppDeletionMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
}>;


export type ScheduleAppDeletionMutation = { __typename?: 'RootMutation', app?: { __typename?: 'AppMutation', scheduleAppDeletion: { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any } } | null };

export type CreateAppVersionMutationVariables = Exact<{
  appVersionInput: AppVersionInput;
}>;


export type CreateAppVersionMutation = { __typename?: 'RootMutation', appVersion: { __typename?: 'AppVersionMutation', createAppVersion: { __typename?: 'AppVersion', id: string } } };

export type CreateAppStoreConnectAppMutationVariables = Exact<{
  appStoreConnectAppInput: AppStoreConnectAppInput;
}>;


export type CreateAppStoreConnectAppMutation = { __typename?: 'RootMutation', appStoreConnectApp: { __typename?: 'AppStoreConnectAppMutation', createAppStoreConnectApp: { __typename?: 'AppStoreConnectApp', id: string, ascAppIdentifier: string } } };

export type DeleteAppStoreConnectAppMutationVariables = Exact<{
  appStoreConnectAppId: Scalars['ID']['input'];
}>;


export type DeleteAppStoreConnectAppMutation = { __typename?: 'RootMutation', appStoreConnectApp: { __typename?: 'AppStoreConnectAppMutation', deleteAppStoreConnectApp: { __typename?: 'DeleteAppStoreConnectAppResult', id: string } } };

export type CreateAndroidBuildMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  job: AndroidJobInput;
  metadata?: InputMaybe<BuildMetadataInput>;
  buildParams?: InputMaybe<BuildParamsInput>;
}>;


export type CreateAndroidBuildMutation = { __typename?: 'RootMutation', build: { __typename?: 'BuildMutation', createAndroidBuild: { __typename?: 'CreateBuildResult', build: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
          | { __typename: 'PartnerActor', id: string, displayName: string }
          | { __typename: 'Robot', id: string, displayName: string }
          | { __typename: 'SSOUser', id: string, displayName: string }
          | { __typename: 'User', id: string, displayName: string }
         | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null }, deprecationInfo?: { __typename?: 'EASBuildDeprecationInfo', type: EasBuildDeprecationInfoType, message: string } | null } } };

export type CreateIosBuildMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  job: IosJobInput;
  metadata?: InputMaybe<BuildMetadataInput>;
  buildParams?: InputMaybe<BuildParamsInput>;
}>;


export type CreateIosBuildMutation = { __typename?: 'RootMutation', build: { __typename?: 'BuildMutation', createIosBuild: { __typename?: 'CreateBuildResult', build: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
          | { __typename: 'PartnerActor', id: string, displayName: string }
          | { __typename: 'Robot', id: string, displayName: string }
          | { __typename: 'SSOUser', id: string, displayName: string }
          | { __typename: 'User', id: string, displayName: string }
         | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null }, deprecationInfo?: { __typename?: 'EASBuildDeprecationInfo', type: EasBuildDeprecationInfoType, message: string } | null } } };

export type UpdateBuildMetadataMutationVariables = Exact<{
  buildId: Scalars['ID']['input'];
  metadata: BuildMetadataInput;
}>;


export type UpdateBuildMetadataMutation = { __typename?: 'RootMutation', build: { __typename?: 'BuildMutation', updateBuildMetadata: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
        | { __typename: 'PartnerActor', id: string, displayName: string }
        | { __typename: 'Robot', id: string, displayName: string }
        | { __typename: 'SSOUser', id: string, displayName: string }
        | { __typename: 'User', id: string, displayName: string }
       | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } } };

export type RetryIosBuildMutationVariables = Exact<{
  buildId: Scalars['ID']['input'];
  jobOverrides: IosJobOverridesInput;
}>;


export type RetryIosBuildMutation = { __typename?: 'RootMutation', build: { __typename?: 'BuildMutation', retryIosBuild: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
        | { __typename: 'PartnerActor', id: string, displayName: string }
        | { __typename: 'Robot', id: string, displayName: string }
        | { __typename: 'SSOUser', id: string, displayName: string }
        | { __typename: 'User', id: string, displayName: string }
       | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } } };

export type CreateConvexTeamConnectionMutationVariables = Exact<{
  convexTeamConnectionData: CreateConvexTeamConnectionInput;
}>;


export type CreateConvexTeamConnectionMutation = { __typename?: 'RootMutation', convexTeamConnection: { __typename?: 'ConvexTeamConnectionMutation', createConvexTeamConnection: { __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null } } };

export type DeleteConvexTeamConnectionMutationVariables = Exact<{
  convexTeamConnectionId: Scalars['ID']['input'];
}>;


export type DeleteConvexTeamConnectionMutation = { __typename?: 'RootMutation', convexTeamConnection: { __typename?: 'ConvexTeamConnectionMutation', deleteConvexTeamConnection: { __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null } } };

export type SetupConvexProjectMutationVariables = Exact<{
  input: SetupConvexProjectInput;
}>;


export type SetupConvexProjectMutation = { __typename?: 'RootMutation', convexProject: { __typename?: 'ConvexProjectMutation', setupConvexProject: { __typename?: 'SetupConvexProjectResult', convexDeploymentName: string, convexDeploymentUrl: string, deployKey: string, convexProject: { __typename?: 'ConvexProject', id: string, convexProjectIdentifier: string, convexProjectName: string, convexProjectSlug: string, createdAt: any, updatedAt: any, convexTeamConnection: { __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null } } } } };

export type DeleteConvexProjectMutationVariables = Exact<{
  convexProjectId: Scalars['ID']['input'];
}>;


export type DeleteConvexProjectMutation = { __typename?: 'RootMutation', convexProject: { __typename?: 'ConvexProjectMutation', deleteConvexProject: string } };

export type SendConvexTeamInviteToVerifiedEmailMutationVariables = Exact<{
  input: SendConvexTeamInviteToVerifiedEmailInput;
}>;


export type SendConvexTeamInviteToVerifiedEmailMutation = { __typename?: 'RootMutation', convexTeamConnection: { __typename?: 'ConvexTeamConnectionMutation', sendConvexTeamInviteToVerifiedEmail: boolean } };

export type CreateDeviceRunSessionMutationVariables = Exact<{
  deviceRunSessionInput: CreateDeviceRunSessionInput;
}>;


export type CreateDeviceRunSessionMutation = { __typename?: 'RootMutation', deviceRunSession: { __typename?: 'DeviceRunSessionMutation', createDeviceRunSession: { __typename?: 'DeviceRunSession', id: string, status: DeviceRunSessionStatus, app: { __typename?: 'App', id: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, turtleJobRun?: { __typename?: 'JobRun', id: string } | null } } };

export type EnsureDeviceRunSessionStoppedMutationVariables = Exact<{
  deviceRunSessionId: Scalars['ID']['input'];
  reason?: InputMaybe<DeviceRunSessionClientStopReason>;
}>;


export type EnsureDeviceRunSessionStoppedMutation = { __typename?: 'RootMutation', deviceRunSession: { __typename?: 'DeviceRunSessionMutation', ensureDeviceRunSessionStopped: { __typename?: 'DeviceRunSession', id: string, status: DeviceRunSessionStatus } } };

export type GetSignedEmbeddedUpdateAssetUploadSpecMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  embeddedUpdateId: Scalars['ID']['input'];
  contentType: Scalars['String']['input'];
}>;


export type GetSignedEmbeddedUpdateAssetUploadSpecMutation = { __typename?: 'RootMutation', embeddedUpdateAsset: { __typename?: 'EmbeddedUpdateAssetMutation', getSignedEmbeddedUpdateAssetUploadSpecifications: { __typename?: 'EmbeddedUpdateAssetUploadSpec', storageKey: string, presignedUrl: string, fields: any } } };

export type UploadEmbeddedUpdateMutationVariables = Exact<{
  input: UploadEmbeddedUpdateInput;
}>;


export type UploadEmbeddedUpdateMutation = { __typename?: 'RootMutation', embeddedUpdate: { __typename?: 'EmbeddedUpdateMutation', uploadEmbeddedUpdate: { __typename?: 'EmbeddedUpdate', id: string, platform: AppPlatform, runtimeVersion: string, channel: string, createdAt: any } } };

export type DeleteEmbeddedUpdateMutationVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type DeleteEmbeddedUpdateMutation = { __typename?: 'RootMutation', embeddedUpdate: { __typename?: 'EmbeddedUpdateMutation', deleteEmbeddedUpdate: { __typename?: 'DeleteEmbeddedUpdateResult', id: string } } };

export type CreateEnvironmentSecretForAccountMutationVariables = Exact<{
  input: CreateEnvironmentSecretInput;
  accountId: Scalars['String']['input'];
}>;


export type CreateEnvironmentSecretForAccountMutation = { __typename?: 'RootMutation', environmentSecret: { __typename?: 'EnvironmentSecretMutation', createEnvironmentSecretForAccount: { __typename?: 'EnvironmentSecret', id: string, name: string, type: EnvironmentSecretType, createdAt: any } } };

export type CreateEnvironmentSecretForAppMutationVariables = Exact<{
  input: CreateEnvironmentSecretInput;
  appId: Scalars['String']['input'];
}>;


export type CreateEnvironmentSecretForAppMutation = { __typename?: 'RootMutation', environmentSecret: { __typename?: 'EnvironmentSecretMutation', createEnvironmentSecretForApp: { __typename?: 'EnvironmentSecret', id: string, name: string, type: EnvironmentSecretType, createdAt: any } } };

export type DeleteEnvironmentSecretMutationVariables = Exact<{
  id: Scalars['String']['input'];
}>;


export type DeleteEnvironmentSecretMutation = { __typename?: 'RootMutation', environmentSecret: { __typename?: 'EnvironmentSecretMutation', deleteEnvironmentSecret: { __typename?: 'DeleteEnvironmentSecretResult', id: string } } };

export type CreateEnvironmentVariableForAccountMutationVariables = Exact<{
  input: CreateSharedEnvironmentVariableInput;
  accountId: Scalars['ID']['input'];
}>;


export type CreateEnvironmentVariableForAccountMutation = { __typename?: 'RootMutation', environmentVariable: { __typename?: 'EnvironmentVariableMutation', createEnvironmentVariableForAccount: { __typename?: 'EnvironmentVariable', id: string, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility?: EnvironmentVariableVisibility | null, type: EnvironmentSecretType } } };

export type CreateEnvironmentVariableForAppMutationVariables = Exact<{
  input: CreateEnvironmentVariableInput;
  appId: Scalars['ID']['input'];
}>;


export type CreateEnvironmentVariableForAppMutation = { __typename?: 'RootMutation', environmentVariable: { __typename?: 'EnvironmentVariableMutation', createEnvironmentVariableForApp: { __typename?: 'EnvironmentVariable', id: string, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility?: EnvironmentVariableVisibility | null, type: EnvironmentSecretType } } };

export type UpdateEnvironmentVariableMutationVariables = Exact<{
  input: UpdateEnvironmentVariableInput;
}>;


export type UpdateEnvironmentVariableMutation = { __typename?: 'RootMutation', environmentVariable: { __typename?: 'EnvironmentVariableMutation', updateEnvironmentVariable: { __typename?: 'EnvironmentVariable', id: string, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility?: EnvironmentVariableVisibility | null, type: EnvironmentSecretType } } };

export type DeleteEnvironmentVariableMutationVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type DeleteEnvironmentVariableMutation = { __typename?: 'RootMutation', environmentVariable: { __typename?: 'EnvironmentVariableMutation', deleteEnvironmentVariable: { __typename?: 'DeleteEnvironmentVariableResult', id: string } } };

export type CreateBulkEnvironmentVariablesForAppMutationVariables = Exact<{
  input: Array<CreateEnvironmentVariableInput> | CreateEnvironmentVariableInput;
  appId: Scalars['ID']['input'];
}>;


export type CreateBulkEnvironmentVariablesForAppMutation = { __typename?: 'RootMutation', environmentVariable: { __typename?: 'EnvironmentVariableMutation', createBulkEnvironmentVariablesForApp: Array<{ __typename?: 'EnvironmentVariable', id: string }> } };

export type CreateFingeprintMutationVariables = Exact<{
  fingerprintData: CreateFingerprintInput;
  appId: Scalars['ID']['input'];
}>;


export type CreateFingeprintMutation = { __typename?: 'RootMutation', fingerprint: { __typename?: 'FingerprintMutation', createOrGetExistingFingerprint: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, builds: { __typename?: 'AppBuildsConnection', edges: Array<{ __typename?: 'AppBuildEdge', node: { __typename?: 'Build', platform: AppPlatform, id: string } }> }, updates: { __typename?: 'AppUpdatesConnection', edges: Array<{ __typename?: 'AppUpdateEdge', node: { __typename?: 'Update', id: string, platform: string } }> } } } };

export type CreateGitHubRepositoryMutationVariables = Exact<{
  githubRepositoryData: CreateGitHubRepositoryInput;
}>;


export type CreateGitHubRepositoryMutation = { __typename?: 'RootMutation', githubRepository: { __typename?: 'GitHubRepositoryMutation', createGitHubRepository: { __typename?: 'GitHubRepository', id: string } } };

export type CreateGitHubRepositorySettingsMutationVariables = Exact<{
  githubRepositorySettingsData: CreateGitHubRepositorySettingsInput;
}>;


export type CreateGitHubRepositorySettingsMutation = { __typename?: 'RootMutation', githubRepositorySettings: { __typename?: 'GitHubRepositorySettingsMutation', createGitHubRepositorySettings: { __typename?: 'GitHubRepositorySettings', id: string } } };

export type UpdateGitHubRepositorySettingsMutationVariables = Exact<{
  githubRepositorySettingsId: Scalars['ID']['input'];
  githubRepositorySettingsData: UpdateGitHubRepositorySettingsInput;
}>;


export type UpdateGitHubRepositorySettingsMutation = { __typename?: 'RootMutation', githubRepositorySettings: { __typename?: 'GitHubRepositorySettingsMutation', updateGitHubRepositorySettings: { __typename?: 'GitHubRepositorySettings', id: string } } };

export type CreateKeystoreGenerationUrlMutationVariables = Exact<{ [key: string]: never; }>;


export type CreateKeystoreGenerationUrlMutation = { __typename?: 'RootMutation', keystoreGenerationUrl: { __typename?: 'KeystoreGenerationUrlMutation', createKeystoreGenerationUrl: { __typename?: 'KeystoreGenerationUrl', id: string, url: string } } };

export type CreateLocalBuildMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  jobInput: LocalBuildJobInput;
  artifactSource: LocalBuildArchiveSourceInput;
  metadata?: InputMaybe<BuildMetadataInput>;
}>;


export type CreateLocalBuildMutation = { __typename?: 'RootMutation', build: { __typename?: 'BuildMutation', createLocalBuild: { __typename?: 'CreateBuildResult', build: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
          | { __typename: 'PartnerActor', id: string, displayName: string }
          | { __typename: 'Robot', id: string, displayName: string }
          | { __typename: 'SSOUser', id: string, displayName: string }
          | { __typename: 'User', id: string, displayName: string }
         | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } } } };

export type SetObserveFeedbackReportStatusMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  reportId: Scalars['ID']['input'];
  status: AppObserveFeedbackReportStatus;
  notes?: InputMaybe<Scalars['String']['input']>;
}>;


export type SetObserveFeedbackReportStatusMutation = { __typename?: 'RootMutation', observeFeedback: { __typename?: 'ObserveFeedbackMutation', setReportStatus: { __typename?: 'AppObserveFeedbackReport', id: string, feedbackId: string, message?: string | null, rating?: number | null, status: AppObserveFeedbackReportStatus, reviewedAt?: any | null, reviewNotes?: string | null, doneAt?: any | null, doneNotes?: string | null, timestamp: any, ingestedAt?: any | null, sessionId?: string | null, appIdentifier: string, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, clientVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, deviceLanguageTag?: string | null, environment?: string | null, easClientId: string, countryCode?: string | null, ratingScale?: { __typename?: 'AppObserveFeedbackRatingScale', min: number, max: number } | null, reviewedBy?:
        | { __typename: 'PartnerActor', id: string, displayName: string }
        | { __typename: 'Robot', id: string, displayName: string }
        | { __typename: 'SSOUser', id: string, displayName: string }
        | { __typename: 'User', id: string, displayName: string }
       | null, doneBy?:
        | { __typename: 'PartnerActor', id: string, displayName: string }
        | { __typename: 'Robot', id: string, displayName: string }
        | { __typename: 'SSOUser', id: string, displayName: string }
        | { __typename: 'User', id: string, displayName: string }
       | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> } } };

export type StartPostHogConnectionMutationVariables = Exact<{
  input: CreatePostHogAccountRequestInput;
}>;


export type StartPostHogConnectionMutation = { __typename?: 'RootMutation', posthogOrganizationConnection: { __typename?: 'PostHogOrganizationConnectionMutation', startPostHogConnection:
      | { __typename: 'PostHogOrganizationConnection', id: string, posthogOrganizationIdentifier: string, posthogOrganizationName: string, posthogRegion: PostHogRegion, createdAt: any, updatedAt: any }
      | { __typename: 'PostHogPendingConnection', url: string }
     } };

export type SetupPostHogProjectMutationVariables = Exact<{
  input: SetupPostHogProjectInput;
}>;


export type SetupPostHogProjectMutation = { __typename?: 'RootMutation', posthogProject: { __typename?: 'PostHogProjectMutation', setupPostHogProject: { __typename?: 'PostHogProject', id: string, posthogProjectIdentifier: string, posthogProjectName: string, posthogProjectToken: string, posthogHost: string, createdAt: any, updatedAt: any, posthogOrganizationConnection: { __typename?: 'PostHogOrganizationConnection', id: string, posthogOrganizationIdentifier: string, posthogOrganizationName: string, posthogRegion: PostHogRegion, createdAt: any, updatedAt: any } } } };

export type DeletePostHogProjectMutationVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type DeletePostHogProjectMutation = { __typename?: 'RootMutation', posthogProject: { __typename?: 'PostHogProjectMutation', deletePostHogProject: string } };

export type CreatePostHogDeepLinkMutationVariables = Exact<{
  input: CreatePostHogDeepLinkInput;
}>;


export type CreatePostHogDeepLinkMutation = { __typename?: 'RootMutation', posthogOrganizationConnection: { __typename?: 'PostHogOrganizationConnectionMutation', createPostHogDeepLink: { __typename?: 'PostHogDeepLink', url: string } } };

export type GetSignedUploadMutationVariables = Exact<{
  contentTypes: Array<Scalars['String']['input']> | Scalars['String']['input'];
}>;


export type GetSignedUploadMutation = { __typename?: 'RootMutation', asset: { __typename?: 'AssetMutation', getSignedAssetUploadSpecifications: { __typename?: 'GetSignedAssetUploadSpecificationsResult', specifications: Array<string> } } };

export type UpdatePublishMutationVariables = Exact<{
  publishUpdateGroupsInput: Array<PublishUpdateGroupInput> | PublishUpdateGroupInput;
}>;


export type UpdatePublishMutation = { __typename?: 'RootMutation', updateBranch: { __typename?: 'UpdateBranchMutation', publishUpdateGroups: Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
        | { __typename: 'PartnerActor', username: string, id: string }
        | { __typename: 'Robot', firstName?: string | null, id: string }
        | { __typename: 'SSOUser', username: string, id: string }
        | { __typename: 'User', username: string, id: string }
       | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }> } };

export type SetCodeSigningInfoMutationVariables = Exact<{
  updateId: Scalars['ID']['input'];
  codeSigningInfo: CodeSigningInfoInput;
}>;


export type SetCodeSigningInfoMutation = { __typename?: 'RootMutation', update: { __typename?: 'UpdateMutation', setCodeSigningInfo: { __typename?: 'Update', id: string, group: string, awaitingCodeSigningInfo: boolean, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, alg: string, sig: string } | null } } };

export type SetRolloutPercentageMutationVariables = Exact<{
  updateId: Scalars['ID']['input'];
  rolloutPercentage: Scalars['Int']['input'];
}>;


export type SetRolloutPercentageMutation = { __typename?: 'RootMutation', update: { __typename?: 'UpdateMutation', setRolloutPercentage: { __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
        | { __typename: 'PartnerActor', username: string, id: string }
        | { __typename: 'Robot', firstName?: string | null, id: string }
        | { __typename: 'SSOUser', username: string, id: string }
        | { __typename: 'User', username: string, id: string }
       | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null } } };

export type GenerateRealtimeLogsCentrifugoConnectionTokenMutationVariables = Exact<{ [key: string]: never; }>;


export type GenerateRealtimeLogsCentrifugoConnectionTokenMutation = { __typename?: 'RootMutation', realtimeLogs: { __typename?: 'RealtimeLogsMutation', generateCentrifugoConnectionToken: { __typename?: 'RealtimeLogsCentrifugoConnectionToken', token: string } } };

export type GenerateRealtimeLogsCentrifugoSubscriptionTokenMutationVariables = Exact<{
  target: RealtimeLogsTargetInput;
  thread?: InputMaybe<Scalars['String']['input']>;
}>;


export type GenerateRealtimeLogsCentrifugoSubscriptionTokenMutation = { __typename?: 'RootMutation', realtimeLogs: { __typename?: 'RealtimeLogsMutation', generateCentrifugoSubscriptionToken: { __typename?: 'RealtimeLogsCentrifugoSubscriptionToken', channel: string, token: string } } };

export type CreateAndroidSubmissionMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  config: AndroidSubmissionConfigInput;
  submittedBuildId?: InputMaybe<Scalars['ID']['input']>;
  archiveSource?: InputMaybe<SubmissionArchiveSourceInput>;
}>;


export type CreateAndroidSubmissionMutation = { __typename?: 'RootMutation', submission: { __typename?: 'SubmissionMutation', createAndroidSubmission: { __typename?: 'CreateSubmissionResult', submission: { __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null } } } };

export type CreateIosSubmissionMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  config: IosSubmissionConfigInput;
  submittedBuildId?: InputMaybe<Scalars['ID']['input']>;
  archiveSource?: InputMaybe<SubmissionArchiveSourceInput>;
}>;


export type CreateIosSubmissionMutation = { __typename?: 'RootMutation', submission: { __typename?: 'SubmissionMutation', createIosSubmission: { __typename?: 'CreateSubmissionResult', submission: { __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null } } } };

export type CancelSubmissionMutationVariables = Exact<{
  submissionId: Scalars['ID']['input'];
}>;


export type CancelSubmissionMutation = { __typename?: 'RootMutation', submission: { __typename?: 'SubmissionMutation', cancelSubmission: { __typename?: 'Submission', id: string, status: SubmissionStatus } } };

export type RetrySubmissionMutationVariables = Exact<{
  parentSubmissionId: Scalars['ID']['input'];
}>;


export type RetrySubmissionMutation = { __typename?: 'RootMutation', submission: { __typename?: 'SubmissionMutation', retrySubmission: { __typename?: 'CreateSubmissionResult', submission: { __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null } } } };

export type BeginSupabaseOAuthMutationVariables = Exact<{
  input: BeginSupabaseOAuthInput;
}>;


export type BeginSupabaseOAuthMutation = { __typename?: 'RootMutation', supabaseConnection: { __typename?: 'SupabaseConnectionMutation', beginSupabaseOAuth: { __typename?: 'SupabaseOAuthStart', url: string } } };

export type SetSupabaseConnectionOrganizationMutationVariables = Exact<{
  input: SetSupabaseConnectionOrganizationInput;
}>;


export type SetSupabaseConnectionOrganizationMutation = { __typename?: 'RootMutation', supabaseConnection: { __typename?: 'SupabaseConnectionMutation', setSupabaseConnectionOrganization: { __typename?: 'SupabaseConnection', id: string, supabaseOrganizationSlug: string, supabaseOrganizationName: string, createdAt: any, updatedAt: any } } };

export type DisconnectSupabaseMutationVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type DisconnectSupabaseMutation = { __typename?: 'RootMutation', supabaseConnection: { __typename?: 'SupabaseConnectionMutation', disconnectSupabase: string } };

export type ProvisionSupabaseProjectMutationVariables = Exact<{
  input: ProvisionSupabaseProjectInput;
}>;


export type ProvisionSupabaseProjectMutation = { __typename?: 'RootMutation', supabaseProject: { __typename?: 'SupabaseProjectMutation', provisionSupabaseProject: { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any } } };

export type ProvisionAdditionalSupabaseProjectMutationVariables = Exact<{
  input: ProvisionAdditionalSupabaseProjectInput;
}>;


export type ProvisionAdditionalSupabaseProjectMutation = { __typename?: 'RootMutation', supabaseProject: { __typename?: 'SupabaseProjectMutation', provisionAdditionalSupabaseProject: { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any } } };

export type LinkSupabaseProjectMutationVariables = Exact<{
  input: LinkSupabaseProjectInput;
}>;


export type LinkSupabaseProjectMutation = { __typename?: 'RootMutation', supabaseProject: { __typename?: 'SupabaseProjectMutation', linkSupabaseProject: { __typename?: 'SupabaseProject', id: string, supabaseProjectRef: string, supabaseProjectName: string, supabaseProjectUrl: string, supabaseRegion: string, createdAt: any, updatedAt: any } } };

export type DeleteSupabaseProjectMutationVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type DeleteSupabaseProjectMutation = { __typename?: 'RootMutation', supabaseProject: { __typename?: 'SupabaseProjectMutation', deleteSupabaseProject: string } };

export type ListSupabaseOrganizationsMutationVariables = Exact<{
  accountId: Scalars['ID']['input'];
}>;


export type ListSupabaseOrganizationsMutation = { __typename?: 'RootMutation', supabaseConnection: { __typename?: 'SupabaseConnectionMutation', listSupabaseOrganizations: Array<{ __typename?: 'SupabaseOrganization', id: string, slug: string, name: string }> } };

export type FetchSupabasePublishableKeyMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
}>;


export type FetchSupabasePublishableKeyMutation = { __typename?: 'RootMutation', supabaseProject: { __typename?: 'SupabaseProjectMutation', fetchSupabasePublishableKey?: string | null } };

export type CreateUploadSessionMutationVariables = Exact<{
  type: UploadSessionType;
  filename?: InputMaybe<Scalars['String']['input']>;
}>;


export type CreateUploadSessionMutation = { __typename?: 'RootMutation', uploadSession: { __typename?: 'UploadSession', createUploadSession: any } };

export type CreateAccountScopedUploadSessionMutationVariables = Exact<{
  accountID: Scalars['ID']['input'];
  type: AccountUploadSessionType;
}>;


export type CreateAccountScopedUploadSessionMutation = { __typename?: 'RootMutation', uploadSession: { __typename?: 'UploadSession', createAccountScopedUploadSession: any } };

export type CreateAppScopedUploadSessionMutationVariables = Exact<{
  appID: Scalars['ID']['input'];
  type: AppUploadSessionType;
}>;


export type CreateAppScopedUploadSessionMutation = { __typename?: 'RootMutation', uploadSession: { __typename?: 'UploadSession', createAppScopedUploadSession: any } };

export type SetUserPreferenceMutationVariables = Exact<{
  key: Scalars['String']['input'];
  value: Scalars['JSON']['input'];
}>;


export type SetUserPreferenceMutation = { __typename?: 'RootMutation', userPreference: { __typename?: 'UserPreferenceMutation', set: { __typename?: 'UserPreference', id: string, key: string, value: any } } };

export type CreateWebhookMutationVariables = Exact<{
  appId: Scalars['String']['input'];
  webhookInput: WebhookInput;
}>;


export type CreateWebhookMutation = { __typename?: 'RootMutation', webhook: { __typename?: 'WebhookMutation', createWebhook: { __typename?: 'Webhook', id: string, event: WebhookType, url: string, createdAt: any, updatedAt: any } } };

export type UpdateWebhookMutationVariables = Exact<{
  webhookId: Scalars['ID']['input'];
  webhookInput: WebhookInput;
}>;


export type UpdateWebhookMutation = { __typename?: 'RootMutation', webhook: { __typename?: 'WebhookMutation', updateWebhook: { __typename?: 'Webhook', id: string, event: WebhookType, url: string, createdAt: any, updatedAt: any } } };

export type DeleteWebhookMutationVariables = Exact<{
  webhookId: Scalars['ID']['input'];
}>;


export type DeleteWebhookMutation = { __typename?: 'RootMutation', webhook: { __typename?: 'WebhookMutation', deleteWebhook: { __typename?: 'DeleteWebhookResult', id: string } } };

export type GetOrCreateWorkflowRevisionFromGitRefMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  fileName: Scalars['String']['input'];
  gitRef: Scalars['String']['input'];
}>;


export type GetOrCreateWorkflowRevisionFromGitRefMutation = { __typename?: 'RootMutation', workflowRevision: { __typename?: 'WorkflowRevisionMutation', getOrCreateWorkflowRevisionFromGitRef: { __typename?: 'WorkflowRevision', id: string, yamlConfig: string, blobSha: string, commitSha?: string | null, createdAt: any, workflow: { __typename?: 'Workflow', id: string } } } };

export type ValidateWorkflowYamlConfigMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  yamlConfig: Scalars['String']['input'];
  referencedFiles?: InputMaybe<Array<WorkflowReferencedFileInput> | WorkflowReferencedFileInput>;
}>;


export type ValidateWorkflowYamlConfigMutation = { __typename?: 'RootMutation', workflowRevision: { __typename?: 'WorkflowRevisionMutation', validateWorkflowYamlConfig: boolean } };

export type CreateWorkflowRunMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  workflowRevisionInput: WorkflowRevisionInput;
  workflowRunInput: WorkflowRunInput;
}>;


export type CreateWorkflowRunMutation = { __typename?: 'RootMutation', workflowRun: { __typename?: 'WorkflowRunMutation', createWorkflowRun: { __typename?: 'WorkflowRun', id: string } } };

export type CreateWorkflowRunFromGitRefMutationVariables = Exact<{
  workflowRevisionId: Scalars['ID']['input'];
  gitRef: Scalars['String']['input'];
  inputs?: InputMaybe<Scalars['JSONObject']['input']>;
  ssh?: InputMaybe<WorkflowRunSshInput>;
}>;


export type CreateWorkflowRunFromGitRefMutation = { __typename?: 'RootMutation', workflowRun: { __typename?: 'WorkflowRunMutation', createWorkflowRunFromGitRef: { __typename?: 'WorkflowRun', id: string } } };

export type CreateExpoGoRepackWorkflowRunMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  projectSource: WorkflowProjectSourceInput;
  sdkVersion?: InputMaybe<Scalars['String']['input']>;
}>;


export type CreateExpoGoRepackWorkflowRunMutation = { __typename?: 'RootMutation', workflowRun: { __typename?: 'WorkflowRunMutation', createExpoGoRepackWorkflowRun: { __typename?: 'WorkflowRun', id: string } } };

export type CancelWorkflowRunMutationVariables = Exact<{
  workflowRunId: Scalars['ID']['input'];
}>;


export type CancelWorkflowRunMutation = { __typename?: 'RootMutation', workflowRun: { __typename?: 'WorkflowRunMutation', cancelWorkflowRun: { __typename?: 'WorkflowRun', id: string } } };

export type AccountByNameQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
}>;


export type AccountByNameQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, name: string, viewerUserPermission2: { __typename?: 'ViewerUserPermission', id: string, permissions: Array<Permission>, effectivePermissions: Array<Permission> } } } };

export type AccountFullUsageQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
  currentDate: Scalars['DateTime']['input'];
  startDate: Scalars['DateTime']['input'];
  endDate: Scalars['DateTime']['input'];
}>;


export type AccountFullUsageQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, name: string, subscription?: { __typename?: 'SubscriptionDetails', id: string, name?: string | null, status?: string | null, nextInvoice?: any | null, nextInvoiceAmountDueCents?: number | null, recurringCents?: number | null, price: number, concurrencies?: { __typename?: 'Concurrencies', total: number, android: number, ios: number } | null, addons: Array<{ __typename?: 'AddonDetails', id: string, name: string, quantity?: number | null }>, upcomingInvoice?: { __typename?: 'Invoice', id: string, total: number, lineItems: Array<{ __typename?: 'InvoiceLineItem', id: string, description: string, amount: number, period: { __typename?: 'InvoicePeriod', start: any, end: any } }> } | null } | null, billingPeriod: { __typename?: 'BillingPeriod', id: string, start: any, end: any, anchor: any }, usageMetrics: { __typename?: 'AccountUsageMetrics', MEDIUM_ANDROID_BUILDS: Array<{ __typename?: 'AccountUsageMetric', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number }>, LARGE_ANDROID_BUILDS: Array<{ __typename?: 'AccountUsageMetric', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number }>, MEDIUM_IOS_BUILDS: Array<{ __typename?: 'AccountUsageMetric', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number }>, LARGE_IOS_BUILDS: Array<{ __typename?: 'AccountUsageMetric', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number }>, EAS_BUILD: { __typename?: 'UsageMetricTotal', id: string, totalCost: number, billingPeriod: { __typename?: 'BillingPeriod', id: string, start: any, end: any, anchor: any }, planMetrics: Array<{ __typename?: 'EstimatedUsage', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, platformBreakdown?: { __typename?: 'EstimatedUsagePlatformBreakdown', ios: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number }, android: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number } } | null, jobTypeBreakdown?: { __typename?: 'EstimatedUsageJobTypeBreakdown', workflows: number, simulator: number, other: number } | null }>, overageMetrics: Array<{ __typename?: 'EstimatedOverageAndCost', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, totalCost: number, metadata?: { __typename?: 'AccountUsageEASBuildMetadata', billingResourceClass?: EasBuildBillingResourceClass | null, platform?: AppPlatform | null } | null }> }, EAS_UPDATE: { __typename?: 'UsageMetricTotal', id: string, totalCost: number, billingPeriod: { __typename?: 'BillingPeriod', id: string, start: any, end: any, anchor: any }, planMetrics: Array<{ __typename?: 'EstimatedUsage', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, platformBreakdown?: { __typename?: 'EstimatedUsagePlatformBreakdown', ios: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number }, android: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number } } | null, jobTypeBreakdown?: { __typename?: 'EstimatedUsageJobTypeBreakdown', workflows: number, simulator: number, other: number } | null }>, overageMetrics: Array<{ __typename?: 'EstimatedOverageAndCost', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, totalCost: number, metadata?: { __typename?: 'AccountUsageEASBuildMetadata', billingResourceClass?: EasBuildBillingResourceClass | null, platform?: AppPlatform | null } | null }> }, EAS_SIMULATOR: { __typename?: 'UsageMetricTotal', id: string, totalCost: number, unavailableServiceUsageMetrics: Array<{ __typename?: 'UnavailableServiceUsageMetric', service: EasService }>, billingPeriod: { __typename?: 'BillingPeriod', id: string, start: any, end: any, anchor: any }, planMetrics: Array<{ __typename?: 'EstimatedUsage', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, platformBreakdown?: { __typename?: 'EstimatedUsagePlatformBreakdown', ios: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number }, android: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number } } | null, jobTypeBreakdown?: { __typename?: 'EstimatedUsageJobTypeBreakdown', workflows: number, simulator: number, other: number } | null }>, overageMetrics: Array<{ __typename?: 'EstimatedOverageAndCost', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, totalCost: number, metadata?: { __typename?: 'AccountUsageEASBuildMetadata', billingResourceClass?: EasBuildBillingResourceClass | null, platform?: AppPlatform | null } | null }> }, IOS_SIMULATOR_MINUTES: Array<{ __typename?: 'AccountUsageMetric', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number }>, ANDROID_SIMULATOR_MINUTES: Array<{ __typename?: 'AccountUsageMetric', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number }> } } } };

export type AccountFreeTierBuildUsageQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
  currentDate: Scalars['DateTime']['input'];
}>;


export type AccountFreeTierBuildUsageQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, subscription?: { __typename?: 'SubscriptionDetails', id: string, name?: string | null } | null, billingPeriod: { __typename?: 'BillingPeriod', id: string, start: any, end: any }, usageMetrics: { __typename?: 'AccountUsageMetrics', EAS_BUILD: { __typename?: 'UsageMetricTotal', id: string, planMetrics: Array<{ __typename?: 'EstimatedUsage', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, platformBreakdown?: { __typename?: 'EstimatedUsagePlatformBreakdown', ios: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number }, android: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number } } | null }> } } } } };

export type AccountUsageForOverageWarningQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
  currentDate: Scalars['DateTime']['input'];
}>;


export type AccountUsageForOverageWarningQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, name: string, subscription?: { __typename?: 'SubscriptionDetails', id: string, name?: string | null } | null, usageMetrics: { __typename?: 'AccountUsageMetrics', EAS_BUILD: { __typename?: 'UsageMetricTotal', id: string, totalCost: number, planMetrics: Array<{ __typename?: 'EstimatedUsage', id: string, serviceMetric: EasServiceMetric, value: number, limit: number }>, overageMetrics: Array<{ __typename?: 'EstimatedOverageAndCost', id: string, value: number, metadata?: { __typename?: 'AccountUsageEASBuildMetadata', billingResourceClass?: EasBuildBillingResourceClass | null, platform?: AppPlatform | null } | null }> } } } } };

export type AccountBillingPeriodQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
  currentDate: Scalars['DateTime']['input'];
}>;


export type AccountBillingPeriodQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, name: string, billingPeriod: { __typename?: 'BillingPeriod', id: string, start: any, end: any, anchor: any } } } };

export type AccountSubscriptionQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
}>;


export type AccountSubscriptionQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, subscription?: { __typename?: 'SubscriptionDetails', id: string, name?: string | null, planId?: string | null } | null } } };

export type AppByIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type AppByIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null } } };

export type AppByFullNameQueryVariables = Exact<{
  fullName: Scalars['String']['input'];
}>;


export type AppByFullNameQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byFullName: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null } } };

export type AppByIdProfileImageUrlQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type AppByIdProfileImageUrlQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, profileImageUrl?: string | null } } };

export type AppByIdWorkflowsQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type AppByIdWorkflowsQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, workflows: Array<{ __typename?: 'Workflow', id: string, name?: string | null, fileName: string, createdAt: any, updatedAt: any, revisionsPaginated: { __typename?: 'WorkflowRevisionsConnection', edges: Array<{ __typename?: 'WorkflowRevisionEdge', node: { __typename?: 'WorkflowRevision', id: string, blobSha: string, commitSha?: string | null, createdAt: any, yamlConfig: string } }> } }> } } };

export type AppByIdWorkflowFileNamesQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type AppByIdWorkflowFileNamesQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, workflows: Array<{ __typename?: 'Workflow', id: string, fileName: string }> } } };

export type AppByIdWorkflowRunsFilteredByStatusQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  status?: InputMaybe<WorkflowRunStatus>;
  limit: Scalars['Int']['input'];
}>;


export type AppByIdWorkflowRunsFilteredByStatusQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, runs: { __typename?: 'AppWorkflowRunsConnection', edges: Array<{ __typename?: 'AppWorkflowRunEdge', node: { __typename?: 'WorkflowRun', id: string, status: WorkflowRunStatus, gitCommitMessage?: string | null, gitCommitHash?: string | null, requestedGitRef?: string | null, pullRequestNumber?: number | null, triggeringLabelName?: string | null, triggerEventType: WorkflowRunTriggerEventType, triggeringSchedule?: string | null, createdAt: any, updatedAt: any, finalizedAt?: any | null, actor?:
              | { __typename: 'PartnerActor', id: string }
              | { __typename: 'Robot', firstName?: string | null, id: string }
              | { __typename: 'SSOUser', username: string, id: string }
              | { __typename: 'User', username: string, id: string }
             | null, errors: Array<{ __typename?: 'WorkflowRunError', title?: string | null, message: string }>, workflow: { __typename?: 'Workflow', id: string, name?: string | null, fileName: string } } }> } } } };

export type AppStoreConnectApiKeyByIdQueryVariables = Exact<{
  ascApiKeyId: Scalars['ID']['input'];
}>;


export type AppStoreConnectApiKeyByIdQuery = { __typename?: 'RootQuery', appStoreConnectApiKey: { __typename?: 'AppStoreConnectApiKeyQuery', byId: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, keyP8: string } } };

export type LatestAppVersionQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  platform: AppPlatform;
  applicationIdentifier: Scalars['String']['input'];
}>;


export type LatestAppVersionQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, latestAppVersionByPlatformAndApplicationIdentifier?: { __typename?: 'AppVersion', id: string, storeVersion: string, buildVersion: string } | null } } };

export type AscAppLinkAppMetadataQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type AscAppLinkAppMetadataQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, fullName: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, appStoreConnectApp?: { __typename?: 'AppStoreConnectApp', id: string, ascAppIdentifier: string, remoteAppStoreConnectApp?: { __typename?: 'RemoteAppStoreConnectApp', ascAppIdentifier: string, bundleIdentifier: string, name?: string | null, appStoreIconUrl?: string | null } | null } | null } } };

export type DiscoverAccessibleAppStoreConnectAppsQueryVariables = Exact<{
  appStoreConnectApiKeyId: Scalars['ID']['input'];
  bundleIdentifier?: InputMaybe<Scalars['String']['input']>;
}>;


export type DiscoverAccessibleAppStoreConnectAppsQuery = { __typename?: 'RootQuery', appStoreConnectApiKey: { __typename?: 'AppStoreConnectApiKeyQuery', byId: { __typename?: 'AppStoreConnectApiKey', id: string, remoteAppStoreConnectApps: Array<{ __typename?: 'RemoteAppStoreConnectApp', ascAppIdentifier: string, bundleIdentifier: string, name?: string | null, appStoreIconUrl?: string | null }> } } };

export type GetAssetSignedUrlsQueryVariables = Exact<{
  updateId: Scalars['ID']['input'];
  storageKeys: Array<Scalars['String']['input']> | Scalars['String']['input'];
}>;


export type GetAssetSignedUrlsQuery = { __typename?: 'RootQuery', asset: { __typename?: 'AssetQuery', signedUrls: Array<{ __typename?: 'AssetSignedUrlResult', storageKey: string, url: string, headers?: any | null }> } };

export type AuditLogsByAccountQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
}>;


export type AuditLogsByAccountQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, auditLogsPaginated: { __typename?: 'AuditLogConnection', edges: Array<{ __typename?: 'AuditLogEdge', cursor: string, node: { __typename?: 'AuditLog', id: string, createdAt: any, websiteMessage: string, targetEntityTypePublicName: string, targetEntityMutationType: TargetEntityMutationType, actor?:
              | { __typename?: 'PartnerActor', id: string, displayName: string }
              | { __typename?: 'Robot', id: string, displayName: string }
              | { __typename?: 'SSOUser', id: string, displayName: string }
              | { __typename?: 'User', id: string, displayName: string }
             | null } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type BackgroundJobReceiptByIdQueryVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type BackgroundJobReceiptByIdQuery = { __typename?: 'RootQuery', backgroundJobReceipt: { __typename?: 'BackgroundJobReceiptQuery', byId: { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any } } };

export type ViewBranchQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  name: Scalars['String']['input'];
}>;


export type ViewBranchQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateBranchByName?: { __typename?: 'UpdateBranch', id: string, name: string } | null } } };

export type ViewLatestUpdateOnBranchQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  branchName: Scalars['String']['input'];
  platform: AppPlatform;
  runtimeVersion: Scalars['String']['input'];
  offset: Scalars['Int']['input'];
  limit: Scalars['Int']['input'];
}>;


export type ViewLatestUpdateOnBranchQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateBranchByName?: { __typename?: 'UpdateBranch', id: string, updates: Array<{ __typename?: 'Update', id: string }> } | null } } };

export type BranchesByAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
}>;


export type BranchesByAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateBranches: Array<{ __typename?: 'UpdateBranch', id: string, name: string, updates: Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
            | { __typename: 'PartnerActor', username: string, id: string }
            | { __typename: 'Robot', firstName?: string | null, id: string }
            | { __typename: 'SSOUser', username: string, id: string }
            | { __typename: 'User', username: string, id: string }
           | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }> }> } } };

export type BranchesBasicPaginatedOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
}>;


export type BranchesBasicPaginatedOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, branchesPaginated: { __typename?: 'AppBranchesConnection', edges: Array<{ __typename?: 'AppBranchEdge', cursor: string, node: { __typename?: 'UpdateBranch', id: string, name: string } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type ViewBranchesOnUpdateChannelQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  channelName: Scalars['String']['input'];
  offset: Scalars['Int']['input'];
  limit: Scalars['Int']['input'];
}>;


export type ViewBranchesOnUpdateChannelQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateChannelByName?: { __typename?: 'UpdateChannel', id: string, updateBranches: Array<{ __typename?: 'UpdateBranch', id: string, name: string, updateGroups: Array<Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
              | { __typename: 'PartnerActor', username: string, id: string }
              | { __typename: 'Robot', firstName?: string | null, id: string }
              | { __typename: 'SSOUser', username: string, id: string }
              | { __typename: 'User', username: string, id: string }
             | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }>> }> } | null } } };

export type BuildsByIdQueryVariables = Exact<{
  buildId: Scalars['ID']['input'];
}>;


export type BuildsByIdQuery = { __typename?: 'RootQuery', builds: { __typename?: 'BuildQuery', byId: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
        | { __typename: 'PartnerActor', id: string, displayName: string }
        | { __typename: 'Robot', id: string, displayName: string }
        | { __typename: 'SSOUser', id: string, displayName: string }
        | { __typename: 'User', id: string, displayName: string }
       | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } } };

export type BuildsWithSubmissionsByIdQueryVariables = Exact<{
  buildId: Scalars['ID']['input'];
}>;


export type BuildsWithSubmissionsByIdQuery = { __typename?: 'RootQuery', builds: { __typename?: 'BuildQuery', byId: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, submissionsPaginated: { __typename?: 'BuildSubmissionsConnection', edges: Array<{ __typename?: 'BuildSubmissionEdge', node: { __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null } }> }, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
        | { __typename: 'PartnerActor', id: string, displayName: string }
        | { __typename: 'Robot', id: string, displayName: string }
        | { __typename: 'SSOUser', id: string, displayName: string }
        | { __typename: 'User', id: string, displayName: string }
       | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } } };

export type BuildsWithFingerprintByIdQueryVariables = Exact<{
  buildId: Scalars['ID']['input'];
}>;


export type BuildsWithFingerprintByIdQuery = { __typename?: 'RootQuery', builds: { __typename?: 'BuildQuery', byId: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, builds: { __typename?: 'AppBuildsConnection', edges: Array<{ __typename?: 'AppBuildEdge', node: { __typename?: 'Build', platform: AppPlatform, id: string } }> }, updates: { __typename?: 'AppUpdatesConnection', edges: Array<{ __typename?: 'AppUpdateEdge', node: { __typename?: 'Update', id: string, platform: string } }> } } | null, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, initiatingActor?:
        | { __typename: 'PartnerActor', id: string, displayName: string }
        | { __typename: 'Robot', id: string, displayName: string }
        | { __typename: 'SSOUser', id: string, displayName: string }
        | { __typename: 'User', id: string, displayName: string }
       | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } } };

export type ViewBuildsOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  offset: Scalars['Int']['input'];
  limit: Scalars['Int']['input'];
  filter?: InputMaybe<BuildFilter>;
}>;


export type ViewBuildsOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, builds: Array<{ __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
          | { __typename: 'PartnerActor', id: string, displayName: string }
          | { __typename: 'Robot', id: string, displayName: string }
          | { __typename: 'SSOUser', id: string, displayName: string }
          | { __typename: 'User', id: string, displayName: string }
         | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null }> } } };

export type ViewChannelRuntimeInsightsOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  channelName: Scalars['String']['input'];
  runtimeVersion: Scalars['String']['input'];
  timespan: InsightsTimespan;
}>;


export type ViewChannelRuntimeInsightsOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateChannelByName?: { __typename?: 'UpdateChannel', id: string, name: string, runtimeInsights: { __typename?: 'UpdateChannelRuntimeInsights', id: string, embeddedUpdateTotalUniqueUsers: number, mostPopularUpdates: Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, platform: string, runtime: { __typename?: 'Runtime', id: string, version: string }, insights: { __typename?: 'UpdateInsights', id: string, totalUniqueUsers: number } }>, uniqueUsersOverTime: { __typename?: 'UniqueUsersOverTimeData', data: { __typename?: 'LineChartData', labels: Array<string>, datasets: Array<{ __typename?: 'LineDataset', id: string, label: string, data: Array<number | null> }> } }, cumulativeMetricsOverTime: { __typename?: 'ChannelRuntimeCumulativeMetricsOverTimeData', data: { __typename?: 'LineChartData', labels: Array<string>, datasets: Array<{ __typename?: 'LineDataset', id: string, label: string, data: Array<number | null> }> }, metricsAtLastTimestamp: Array<{ __typename?: 'LineDatapoint', id: string, label: string, data: number }> } } } | null } } };

export type ViewUpdateChannelBasicInfoOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  channelName: Scalars['String']['input'];
}>;


export type ViewUpdateChannelBasicInfoOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateChannelByName?: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } | null } } };

export type ViewUpdateChannelOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  channelName: Scalars['String']['input'];
  filter?: InputMaybe<UpdatesFilter>;
}>;


export type ViewUpdateChannelOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateChannelByName?: { __typename?: 'UpdateChannel', id: string, isPaused: boolean, isProtected: boolean, name: string, updatedAt: any, createdAt: any, branchMapping: string, updateBranches: Array<{ __typename?: 'UpdateBranch', id: string, name: string, updateGroups: Array<Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
              | { __typename: 'PartnerActor', username: string, id: string }
              | { __typename: 'Robot', firstName?: string | null, id: string }
              | { __typename: 'SSOUser', username: string, id: string }
              | { __typename: 'User', username: string, id: string }
             | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }>> }> } | null } } };

export type ViewUpdateChannelsOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  offset: Scalars['Int']['input'];
  limit: Scalars['Int']['input'];
}>;


export type ViewUpdateChannelsOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateChannels: Array<{ __typename?: 'UpdateChannel', id: string, isPaused: boolean, isProtected: boolean, name: string, updatedAt: any, createdAt: any, branchMapping: string, updateBranches: Array<{ __typename?: 'UpdateBranch', id: string, name: string, updateGroups: Array<Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
              | { __typename: 'PartnerActor', username: string, id: string }
              | { __typename: 'Robot', firstName?: string | null, id: string }
              | { __typename: 'SSOUser', username: string, id: string }
              | { __typename: 'User', username: string, id: string }
             | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }>> }> }> } } };

export type ViewUpdateChannelsPaginatedOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
}>;


export type ViewUpdateChannelsPaginatedOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, channelsPaginated: { __typename?: 'AppChannelsConnection', edges: Array<{ __typename?: 'AppChannelEdge', cursor: string, node: { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type ConvexTeamConnectionsByAccountIdQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
}>;


export type ConvexTeamConnectionsByAccountIdQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, convexTeamConnections: Array<{ __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null }> } } };

export type ConvexProjectByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type ConvexProjectByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, convexProject?: { __typename?: 'ConvexProject', id: string, convexProjectIdentifier: string, convexProjectName: string, convexProjectSlug: string, createdAt: any, updatedAt: any, convexTeamConnection: { __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null } } | null } } };

export type SimulatorAvailabilityQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filter?: InputMaybe<Array<Scalars['String']['input']> | Scalars['String']['input']>;
}>;


export type SimulatorAvailabilityQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, ownerAccount: { __typename?: 'Account', id: string, name: string, accountFeatureGates: any } } } };

export type DeviceRunSessionEventsByIdQueryVariables = Exact<{
  deviceRunSessionId: Scalars['ID']['input'];
}>;


export type DeviceRunSessionEventsByIdQuery = { __typename?: 'RootQuery', deviceRunSessions: { __typename?: 'DeviceRunSessionQuery', byId: { __typename?: 'DeviceRunSession', id: string, status: DeviceRunSessionStatus, artifacts: Array<{ __typename?: 'DeviceRunSessionArtifact', id: string, downloadUrl: string, metadata?: any | null }> } } };

export type DeviceRunSessionJobRunErrorsByIdQueryVariables = Exact<{
  deviceRunSessionId: Scalars['ID']['input'];
}>;


export type DeviceRunSessionJobRunErrorsByIdQuery = { __typename?: 'RootQuery', deviceRunSessions: { __typename?: 'DeviceRunSessionQuery', byId: { __typename?: 'DeviceRunSession', id: string, turtleJobRun?: { __typename?: 'JobRun', id: string, logFileUrls: Array<string>, errors: Array<{ __typename?: 'JobRunError', errorCode: string, message: string, docsUrl?: string | null }> } | null } } };

export type DeviceRunSessionByIdQueryVariables = Exact<{
  deviceRunSessionId: Scalars['ID']['input'];
}>;


export type DeviceRunSessionByIdQuery = { __typename?: 'RootQuery', deviceRunSessions: { __typename?: 'DeviceRunSessionQuery', byId: { __typename?: 'DeviceRunSession', id: string, name?: string | null, tags: Array<string>, publicPreview: boolean, hasEmbedOrigins: boolean, status: DeviceRunSessionStatus, type: DeviceRunSessionType, platform: AppPlatform, createdAt: any, startedAt?: any | null, finishedAt?: any | null, updatedAt: any, app: { __typename?: 'App', id: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, artifacts: Array<{ __typename?: 'DeviceRunSessionArtifact', id: string, name: string, filename: string, downloadUrl: string, fileSizeBytes?: number | null, metadata?: any | null, createdAt: any, updatedAt: any }>, remoteConfig?:
        | { __typename: 'AgentDeviceRunSessionRemoteConfig', agentDeviceRemoteSessionUrl: string, agentDeviceRemoteSessionToken: string, webPreviewUrl?: string | null, webPreviewToken?: string | null, previewApiUrl?: string | null, egressUrl?: string | null, egressToken?: string | null, egressFingerprint?: string | null, egressPort?: number | null }
        | { __typename: 'AppiumRunSessionRemoteConfig', egressUrl?: string | null, egressToken?: string | null, egressFingerprint?: string | null, egressPort?: number | null, appiumUrl: string, capabilities: any, webPreviewUrl?: string | null, webPreviewToken?: string | null, previewApiUrl?: string | null }
        | { __typename: 'ArgentRunSessionRemoteConfig', egressUrl?: string | null, egressToken?: string | null, egressFingerprint?: string | null, egressPort?: number | null, toolsUrl: string, toolsAuthToken?: string | null, webPreviewUrl?: string | null, webPreviewToken?: string | null, previewApiUrl?: string | null }
        | { __typename: 'ServeSimRunSessionRemoteConfig', egressUrl?: string | null, egressToken?: string | null, egressFingerprint?: string | null, egressPort?: number | null, previewUrl: string, previewToken?: string | null, previewApiUrl?: string | null }
        | { __typename: 'WebPreviewOnlyRunSessionRemoteConfig', egressUrl?: string | null, egressToken?: string | null, egressFingerprint?: string | null, egressPort?: number | null, previewApiUrl?: string | null, previewUrl: string, previewToken?: string | null }
       | null, turtleJobRun?: { __typename?: 'JobRun', id: string, status: JobRunStatus } | null } } };

export type DeviceRunSessionProfilesQueryVariables = Exact<{ [key: string]: never; }>;


export type DeviceRunSessionProfilesQuery = { __typename?: 'RootQuery', deviceRunSessions: { __typename?: 'DeviceRunSessionQuery', profiles: { __typename?: 'DeviceRunSessionProfiles', ios: { __typename?: 'IosDeviceRunSessionProfiles', devices: Array<{ __typename?: 'IosDeviceRunSessionDevice', identifier: string, displayName: string, isDefault: boolean }> }, android: { __typename?: 'AndroidDeviceRunSessionProfiles', devices: Array<{ __typename?: 'AndroidDeviceRunSessionDevice', identifier: string, displayName: string, isDefault: boolean }> } } } };

export type DeviceRunSessionsByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<DeviceRunSessionFilterInput>;
}>;


export type DeviceRunSessionsByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, deviceRunSessionsPaginated: { __typename?: 'AppDeviceRunSessionsConnection', edges: Array<{ __typename?: 'AppDeviceRunSessionEdge', cursor: string, node: { __typename?: 'DeviceRunSession', id: string, name?: string | null, tags: Array<string>, status: DeviceRunSessionStatus, type: DeviceRunSessionType, platform: AppPlatform, createdAt: any, startedAt?: any | null, finishedAt?: any | null, app: { __typename?: 'App', id: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, turtleJobRun?: { __typename?: 'JobRun', id: string, status: JobRunStatus } | null } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type ViewEmbeddedUpdateByIdQueryVariables = Exact<{
  embeddedUpdateId: Scalars['ID']['input'];
  appId: Scalars['ID']['input'];
}>;


export type ViewEmbeddedUpdateByIdQuery = { __typename?: 'RootQuery', embeddedUpdates: { __typename?: 'EmbeddedUpdateQuery', byId: { __typename?: 'EmbeddedUpdate', id: string, platform: AppPlatform, runtimeVersion: string, channel: string, createdAt: any, launchAsset: { __typename?: 'EmbeddedUpdateAsset', id: string, fileSize: number, finalFileSize?: number | null, fileSHA256: string } } } };

export type ViewEmbeddedUpdatesPaginatedQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  first: Scalars['Int']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<EmbeddedUpdateFilterInput>;
}>;


export type ViewEmbeddedUpdatesPaginatedQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, embeddedUpdatesPaginated: { __typename?: 'AppEmbeddedUpdatesConnection', edges: Array<{ __typename?: 'AppEmbeddedUpdateEdge', cursor: string, node: { __typename?: 'EmbeddedUpdate', id: string, platform: AppPlatform, runtimeVersion: string, channel: string, createdAt: any, launchAsset: { __typename?: 'EmbeddedUpdateAsset', id: string, fileSize: number, finalFileSize?: number | null, fileSHA256: string } } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type EnvironmentSecretsByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type EnvironmentSecretsByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, ownerAccount: { __typename?: 'Account', id: string, environmentSecrets: Array<{ __typename?: 'EnvironmentSecret', id: string, name: string, type: EnvironmentSecretType, createdAt: any }> }, environmentSecrets: Array<{ __typename?: 'EnvironmentSecret', id: string, name: string, type: EnvironmentSecretType, createdAt: any }> } } };

export type AppEnvironmentVariableEnvironmentsQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type AppEnvironmentVariableEnvironmentsQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, environmentVariableEnvironments: Array<any> } } };

export type EnvironmentVariablesIncludingSensitiveByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filterNames?: InputMaybe<Array<Scalars['String']['input']> | Scalars['String']['input']>;
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  includeFileContent: Scalars['Boolean']['input'];
}>;


export type EnvironmentVariablesIncludingSensitiveByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, environmentVariablesIncludingSensitive: Array<{ __typename?: 'EnvironmentVariableWithSecret', id: string, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility: EnvironmentVariableVisibility, type: EnvironmentSecretType, valueWithFileContent?: string | null }> } } };

export type EnvironmentVariablesByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filterNames?: InputMaybe<Array<Scalars['String']['input']> | Scalars['String']['input']>;
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  includeFileContent: Scalars['Boolean']['input'];
}>;


export type EnvironmentVariablesByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, environmentVariables: Array<{ __typename?: 'EnvironmentVariable', id: string, linkedEnvironments?: Array<any> | null, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility?: EnvironmentVariableVisibility | null, type: EnvironmentSecretType, valueWithFileContent?: string | null }> } } };

export type EnvironmentVariablesSharedQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filterNames?: InputMaybe<Array<Scalars['String']['input']> | Scalars['String']['input']>;
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  includeFileContent: Scalars['Boolean']['input'];
}>;


export type EnvironmentVariablesSharedQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, ownerAccount: { __typename?: 'Account', id: string, environmentVariables: Array<{ __typename?: 'EnvironmentVariable', id: string, linkedEnvironments?: Array<any> | null, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility?: EnvironmentVariableVisibility | null, type: EnvironmentSecretType, valueWithFileContent?: string | null }> } } } };

export type EnvironmentVariablesSharedWithSensitiveQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filterNames?: InputMaybe<Array<Scalars['String']['input']> | Scalars['String']['input']>;
  environment?: InputMaybe<Scalars['EnvironmentVariableEnvironment']['input']>;
  includeFileContent: Scalars['Boolean']['input'];
}>;


export type EnvironmentVariablesSharedWithSensitiveQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, ownerAccount: { __typename?: 'Account', id: string, environmentVariablesIncludingSensitive: Array<{ __typename?: 'EnvironmentVariableWithSecret', id: string, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility: EnvironmentVariableVisibility, type: EnvironmentSecretType, valueWithFileContent?: string | null }> } } } };

export type ExperimentationConfigsQueryVariables = Exact<{ [key: string]: never; }>;


export type ExperimentationConfigsQuery = { __typename?: 'RootQuery', experimentation: { __typename?: 'ExperimentationQuery', userConfig: any, accountConfig: any, deviceConfig: any } };

export type FingerprintsByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
  first?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  fingerprintFilter?: InputMaybe<FingerprintFilterInput>;
}>;


export type FingerprintsByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, fingerprintsPaginated: { __typename?: 'AppFingerprintsConnection', edges: Array<{ __typename?: 'AppFingerprintEdge', node: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, builds: { __typename?: 'AppBuildsConnection', edges: Array<{ __typename?: 'AppBuildEdge', node: { __typename?: 'Build', platform: AppPlatform, id: string } }> }, updates: { __typename?: 'AppUpdatesConnection', edges: Array<{ __typename?: 'AppUpdateEdge', node: { __typename?: 'Update', id: string, platform: string } }> } } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } } };

export type GitHubRepositoryAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type GitHubRepositoryAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string }, githubRepository?: { __typename?: 'GitHubRepository', id: string, githubRepositoryIdentifier: number, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string, githubRepoUrl: string } } | null, githubRepositorySettings?: { __typename?: 'GitHubRepositorySettings', id: string, baseDirectory: string } | null } } };

export type GitHubRepositoryInstallationsQueryVariables = Exact<{
  accountName: Scalars['String']['input'];
}>;


export type GitHubRepositoryInstallationsQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byName: { __typename?: 'Account', id: string, githubAppInstallations: Array<{ __typename?: 'GitHubAppInstallation', id: string, installationIdentifier: number, metadata: { __typename?: 'GitHubAppInstallationMetadata', githubAccountName?: string | null, githubAccountType?: GitHubAppInstallationAccountType | null, installationStatus: GitHubAppInstallationStatus }, registration?: { __typename?: 'GitHubAppRegistration', id: string, origin: string } | null }> } } };

export type GitHubRepositoryPageQueryVariables = Exact<{
  registrationId: Scalars['ID']['input'];
  installationIdentifier: Scalars['Int']['input'];
  after?: InputMaybe<Scalars['String']['input']>;
}>;


export type GitHubRepositoryPageQuery = { __typename?: 'RootQuery', githubAppRegistrations: { __typename?: 'GitHubAppRegistrationQuery', byId: { __typename?: 'GitHubAppRegistration', id: string, repositoriesForViewer: { __typename?: 'GitHubAppRegistrationRepositoriesConnection', edges: Array<{ __typename?: 'GitHubAppRegistrationRepositoryEdge', node: { __typename?: 'AccessibleGitHubRepository', id: number, nodeId: string, name: string, owner: { __typename?: 'AccessibleGitHubRepositoryOwner', login: string } } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, endCursor?: string | null } } } } };

export type GoogleServiceAccountKeyByIdQueryVariables = Exact<{
  ascApiKeyId: Scalars['ID']['input'];
}>;


export type GoogleServiceAccountKeyByIdQuery = { __typename?: 'RootQuery', googleServiceAccountKey: { __typename?: 'GoogleServiceAccountKeyQuery', byId: { __typename?: 'GoogleServiceAccountKey', id: string, keyJson: string } } };

export type ObserveErrorQueryAccessQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type ObserveErrorQueryAccessQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', errorQueryAccess: { __typename?: 'AppObserveQueryAccess', maxLookbackDays?: number | null, earliestAccessibleTime?: any | null } } } } };

export type AppObserveAppVersionsQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  input: AppObserveReleasesInput;
}>;


export type AppObserveAppVersionsQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', appVersions: Array<{ __typename?: 'AppObserveAppVersion', appVersion: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number, buildNumbers: Array<{ __typename?: 'AppObserveAppBuildNumber', appBuildNumber: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number, easBuilds: Array<{ __typename?: 'AppObserveAppEasBuild', easBuildId: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number }> }>, updates: Array<{ __typename?: 'AppObserveAppUpdate', appUpdateId: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number, easBuilds: Array<{ __typename?: 'AppObserveAppEasBuild', easBuildId: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number }> }>, metrics: Array<{ __typename?: 'AppObserveAppVersionMetric', metricName: string, eventCount: number, statistics: { __typename?: 'AppObserveVersionMarkerStatistics', min?: number | null, max?: number | null, median?: number | null, average?: number | null, p80?: number | null, p90?: number | null, p99?: number | null } }> }> } } } };

export type AppObserveMetricsListQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filter?: InputMaybe<AppObserveMetricsListFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  orderBy?: InputMaybe<AppObserveMetricsListOrderBy>;
}>;


export type AppObserveMetricsListQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', metrics: { __typename?: 'AppObserveMetrics', list: { __typename?: 'AppObserveMetricConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveMetricEdge', cursor: string, node: { __typename?: 'AppObserveMetric', id: string, name: string, value: number, timestamp: any, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, deviceModel: string, deviceOs: string, deviceOsVersion: string, countryCode?: string | null, sessionId?: string | null, easClientId: string, customParams?: any | null, routeName?: string | null } }> } } } } } };

export type AppObserveUserEventListQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filter?: InputMaybe<AppObserveUserEventListFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  orderBy?: InputMaybe<AppObserveUserEventListOrderBy>;
}>;


export type AppObserveUserEventListQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', userEvents: { __typename?: 'AppObserveUserEvents', list: { __typename?: 'AppObserveUserEventConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveUserEventEdge', cursor: string, node: { __typename?: 'AppObserveUserEvent', id: string, name: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> } }> } } } } } };

export type AppObserveUserEventNamesQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  input: AppObserveUserEventNamesInput;
}>;


export type AppObserveUserEventNamesQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', userEvents: { __typename?: 'AppObserveUserEvents', names: { __typename?: 'AppObserveUserEventNames', isTruncated: boolean, names: Array<{ __typename?: 'AppObserveUserEventName', name: string, count: number }> } } } } } };

export type AppObserveNavigationRoutesQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filter: AppObserveNavigationFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  orderBy?: InputMaybe<AppObserveNavigationOrderBy>;
}>;


export type AppObserveNavigationRoutesQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', navigation: { __typename?: 'AppObserveNavigation', routes: { __typename?: 'AppObserveNavigationRoutesConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveNavigationRouteEdge', cursor: string, node: { __typename?: 'AppObserveNavigationRoute', routeName: string, coldTtr: { __typename?: 'AppObserveNavigationStat', count: number, median?: number | null, p90?: number | null }, warmTtr: { __typename?: 'AppObserveNavigationStat', count: number, median?: number | null, p90?: number | null }, tti: { __typename?: 'AppObserveNavigationStat', count: number, median?: number | null, p90?: number | null } } }> } } } } } };

export type AppObserveErrorGroupsQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  input: AppObserveErrorsGroupsInput;
}>;


export type AppObserveErrorGroupsQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', errors: { __typename?: 'AppObserveErrors', groups: { __typename?: 'AppObserveErrorGroups', isTruncated: boolean, groups: Array<{ __typename?: 'AppObserveErrorGroup', fingerprint: string, exceptionType?: string | null, exceptionMessage?: string | null, errorSource?: string | null, severity: AppObserveErrorSeverity, isFatal: boolean, eventCount: number, uniqueUserCount: number, affectedSessionCount: number, firstSeenAt: any, lastSeenAt: any, platforms: Array<string> }> } } } } } };

export type AppObserveErrorOccurrencesQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filter?: InputMaybe<AppObserveErrorOccurrencesFilter>;
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  orderBy?: InputMaybe<AppObserveErrorOccurrencesOrderBy>;
}>;


export type AppObserveErrorOccurrencesQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', errors: { __typename?: 'AppObserveErrors', occurrences: { __typename?: 'AppObserveErrorConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveErrorEdge', cursor: string, node: { __typename?: 'AppObserveError', id: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, type?: string | null, message?: string | null, source?: string | null, fingerprint?: string | null, isFatal?: boolean | null, stacktrace?: string | null, body?: string | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> } }> } } } } } };

export type AppObserveSessionEventsQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  id: Scalars['ID']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  metricsOrderBy?: InputMaybe<AppObserveMetricsListOrderBy>;
  logsOrderBy?: InputMaybe<AppObserveLogsOrderBy>;
  spansOrderBy?: InputMaybe<AppObserveSpanListOrderBy>;
}>;


export type AppObserveSessionEventsQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', session: { __typename?: 'AppObserveSession', id: string, metrics: { __typename?: 'AppObserveMetricConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveMetricEdge', node: { __typename?: 'AppObserveMetric', id: string, name: string, value: number, timestamp: any, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, deviceModel: string, deviceOs: string, deviceOsVersion: string, countryCode?: string | null, sessionId?: string | null, easClientId: string, customParams?: any | null, routeName?: string | null } }> }, logs: { __typename?: 'AppObserveLogConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveLogEdge', node:
                | { __typename: 'AppObserveError', id: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, type?: string | null, message?: string | null, source?: string | null, fingerprint?: string | null, isFatal?: boolean | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> }
                | { __typename: 'AppObserveUserEvent', id: string, name: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> }
               }> }, spans: { __typename?: 'AppObserveSpanConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveSpanEdge', node: { __typename?: 'AppObserveSpan', id: string, traceId: string, spanId: string, parentSpanId?: string | null, name: string, kind: AppObserveSpanKind, startTimestamp: any, endTimestamp: any, durationMs: number, statusCode: AppObserveSpanStatusCode, statusMessage?: string | null, sessionId?: string | null, droppedAttributesCount: number, droppedEventsCount: number, droppedLinksCount: number, ingestedAt?: any | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, http?: { __typename?: 'AppObserveSpanHttp', method?: string | null, statusCode?: number | null, urlHost?: string | null, urlFull?: string | null, protocolVersion?: string | null, requestSize?: number | null, responseSize?: number | null, errorType?: string | null } | null, attributes: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }>, events: Array<{ __typename?: 'AppObserveSpanEvent', name: string, timestamp: any, attributes: any }> } }> } } } } } };

export type AppObserveSpanListQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filter: AppObserveSpanListFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  orderBy?: InputMaybe<AppObserveSpanListOrderBy>;
}>;


export type AppObserveSpanListQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', traces: { __typename?: 'AppObserveTraces', spans: { __typename?: 'AppObserveSpanConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveSpanEdge', cursor: string, node: { __typename?: 'AppObserveSpan', id: string, traceId: string, spanId: string, parentSpanId?: string | null, name: string, kind: AppObserveSpanKind, startTimestamp: any, endTimestamp: any, durationMs: number, statusCode: AppObserveSpanStatusCode, statusMessage?: string | null, sessionId?: string | null, droppedAttributesCount: number, droppedEventsCount: number, droppedLinksCount: number, ingestedAt?: any | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, http?: { __typename?: 'AppObserveSpanHttp', method?: string | null, statusCode?: number | null, urlHost?: string | null, urlFull?: string | null, protocolVersion?: string | null, requestSize?: number | null, responseSize?: number | null, errorType?: string | null } | null, attributes: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }>, events: Array<{ __typename?: 'AppObserveSpanEvent', name: string, timestamp: any, attributes: any }> } }> } } } } } };

export type AppObserveSpanNamesQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  input: AppObserveSpanNamesInput;
}>;


export type AppObserveSpanNamesQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', traces: { __typename?: 'AppObserveTraces', names: { __typename?: 'AppObserveSpanNames', isTruncated: boolean, names: Array<{ __typename?: 'AppObserveSpanName', name: string, kind: AppObserveSpanKind, count: number }> } } } } } };

export type AppObserveTraceByIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  id: Scalars['ID']['input'];
}>;


export type AppObserveTraceByIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', traces: { __typename?: 'AppObserveTraces', trace?: { __typename?: 'AppObserveTrace', id: string, isTruncated: boolean, spans: Array<{ __typename?: 'AppObserveSpan', id: string, traceId: string, spanId: string, parentSpanId?: string | null, name: string, kind: AppObserveSpanKind, startTimestamp: any, endTimestamp: any, durationMs: number, statusCode: AppObserveSpanStatusCode, statusMessage?: string | null, sessionId?: string | null, droppedAttributesCount: number, droppedEventsCount: number, droppedLinksCount: number, ingestedAt?: any | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, http?: { __typename?: 'AppObserveSpanHttp', method?: string | null, statusCode?: number | null, urlHost?: string | null, urlFull?: string | null, protocolVersion?: string | null, requestSize?: number | null, responseSize?: number | null, errorType?: string | null } | null, attributes: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }>, events: Array<{ __typename?: 'AppObserveSpanEvent', name: string, timestamp: any, attributes: any }> }> } | null } } } } };

export type AppObserveMetricByIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  id: Scalars['ID']['input'];
}>;


export type AppObserveMetricByIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', metrics: { __typename?: 'AppObserveMetrics', metric?: { __typename?: 'AppObserveMetric', id: string, name: string, value: number, timestamp: any, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, deviceModel: string, deviceOs: string, deviceOsVersion: string, countryCode?: string | null, sessionId?: string | null, easClientId: string, customParams?: any | null, routeName?: string | null } | null } } } } };

export type AppObserveLogByIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  id: Scalars['ID']['input'];
}>;


export type AppObserveLogByIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', log?:
          | { __typename: 'AppObserveError', id: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, type?: string | null, message?: string | null, source?: string | null, fingerprint?: string | null, isFatal?: boolean | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> }
          | { __typename: 'AppObserveUserEvent', id: string, name: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> }
         | null } } } };

export type AppObserveFeedbackSummaryQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  input: AppObserveFeedbackSummaryInput;
}>;


export type AppObserveFeedbackSummaryQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', feedback: { __typename?: 'AppObserveFeedback', summary: { __typename?: 'AppObserveFeedbackSummary', isTruncated: boolean, totalGroupCount: number, totalReportCount: number, groups: Array<{ __typename?: 'AppObserveFeedbackGroup', feedbackId: string, reportCount: number, messageCount: number, ratingCount: number, averageScore?: number | null, firstSeenAt: any, lastSeenAt: any, scales: Array<{ __typename?: 'AppObserveFeedbackScaleSummary', min: number, max: number, ratingCount: number, averageRating: number, firstSeenAt: any, lastSeenAt: any, ratingCounts: Array<{ __typename?: 'AppObserveFeedbackRatingCount', rating: number, count: number }> }> }> } } } } } };

export type AppObserveFeedbackListQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  filter: AppObserveFeedbackListFilter;
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  orderBy?: InputMaybe<AppObserveFeedbackListOrderBy>;
}>;


export type AppObserveFeedbackListQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', feedback: { __typename?: 'AppObserveFeedback', list: { __typename?: 'AppObserveFeedbackReportConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, endCursor?: string | null }, edges: Array<{ __typename?: 'AppObserveFeedbackReportEdge', cursor: string, node: { __typename?: 'AppObserveFeedbackReport', id: string, feedbackId: string, message?: string | null, rating?: number | null, status: AppObserveFeedbackReportStatus, reviewedAt?: any | null, reviewNotes?: string | null, doneAt?: any | null, doneNotes?: string | null, timestamp: any, ingestedAt?: any | null, sessionId?: string | null, appIdentifier: string, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, clientVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, deviceLanguageTag?: string | null, environment?: string | null, easClientId: string, countryCode?: string | null, ratingScale?: { __typename?: 'AppObserveFeedbackRatingScale', min: number, max: number } | null, reviewedBy?:
                  | { __typename: 'PartnerActor', id: string, displayName: string }
                  | { __typename: 'Robot', id: string, displayName: string }
                  | { __typename: 'SSOUser', id: string, displayName: string }
                  | { __typename: 'User', id: string, displayName: string }
                 | null, doneBy?:
                  | { __typename: 'PartnerActor', id: string, displayName: string }
                  | { __typename: 'Robot', id: string, displayName: string }
                  | { __typename: 'SSOUser', id: string, displayName: string }
                  | { __typename: 'User', id: string, displayName: string }
                 | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> } }> } } } } } };

export type AppObserveFeedbackReportByIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  id: Scalars['ID']['input'];
}>;


export type AppObserveFeedbackReportByIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, observe: { __typename?: 'AppObserve', feedback: { __typename?: 'AppObserveFeedback', report?: { __typename?: 'AppObserveFeedbackReport', id: string, feedbackId: string, message?: string | null, rating?: number | null, status: AppObserveFeedbackReportStatus, reviewedAt?: any | null, reviewNotes?: string | null, doneAt?: any | null, doneNotes?: string | null, timestamp: any, ingestedAt?: any | null, sessionId?: string | null, appIdentifier: string, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, clientVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, deviceLanguageTag?: string | null, environment?: string | null, easClientId: string, countryCode?: string | null, ratingScale?: { __typename?: 'AppObserveFeedbackRatingScale', min: number, max: number } | null, reviewedBy?:
              | { __typename: 'PartnerActor', id: string, displayName: string }
              | { __typename: 'Robot', id: string, displayName: string }
              | { __typename: 'SSOUser', id: string, displayName: string }
              | { __typename: 'User', id: string, displayName: string }
             | null, doneBy?:
              | { __typename: 'PartnerActor', id: string, displayName: string }
              | { __typename: 'Robot', id: string, displayName: string }
              | { __typename: 'SSOUser', id: string, displayName: string }
              | { __typename: 'User', id: string, displayName: string }
             | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> } | null } } } } };

export type PostHogOrganizationConnectionByAccountIdQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
}>;


export type PostHogOrganizationConnectionByAccountIdQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, posthogOrganizationConnection?: { __typename?: 'PostHogOrganizationConnection', id: string, posthogOrganizationIdentifier: string, posthogOrganizationName: string, posthogRegion: PostHogRegion, createdAt: any, updatedAt: any } | null } } };

export type PostHogProjectByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type PostHogProjectByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, posthogProject?: { __typename?: 'PostHogProject', id: string, posthogProjectIdentifier: string, posthogProjectName: string, posthogProjectToken: string, posthogHost: string, createdAt: any, updatedAt: any, posthogOrganizationConnection: { __typename?: 'PostHogOrganizationConnection', id: string, posthogOrganizationIdentifier: string, posthogOrganizationName: string, posthogRegion: PostHogRegion, createdAt: any, updatedAt: any } } | null } } };

export type GetAssetMetadataQueryVariables = Exact<{
  storageKeys: Array<Scalars['String']['input']> | Scalars['String']['input'];
}>;


export type GetAssetMetadataQuery = { __typename?: 'RootQuery', asset: { __typename?: 'AssetQuery', metadata: Array<{ __typename?: 'AssetMetadataResult', storageKey: string, status: AssetMetadataStatus }> } };

export type GetAssetLimitPerUpdateGroupForAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type GetAssetLimitPerUpdateGroupForAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, assetLimitPerUpdateGroup: number } } };

export type ViewRuntimesOnBranchQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  name: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<RuntimeFilterInput>;
}>;


export type ViewRuntimesOnBranchQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateBranchByName?: { __typename?: 'UpdateBranch', id: string, runtimes: { __typename?: 'RuntimesConnection', edges: Array<{ __typename?: 'RuntimeEdge', cursor: string, node: { __typename?: 'Runtime', id: string, version: string } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null } } } | null } } };

export type StatuspageServiceByServiceNamesQueryVariables = Exact<{
  serviceNames: Array<StatuspageServiceName> | StatuspageServiceName;
}>;


export type StatuspageServiceByServiceNamesQuery = { __typename?: 'RootQuery', statuspageService: { __typename?: 'StatuspageServiceQuery', byServiceNames: Array<{ __typename?: 'StatuspageService', id: string, name: StatuspageServiceName, status: StatuspageServiceStatus, incidents: Array<{ __typename?: 'StatuspageIncident', id: string, status: StatuspageIncidentStatus, name: string, impact: StatuspageIncidentImpact, shortlink: string }> }> } };

export type SubmissionsByIdQueryVariables = Exact<{
  submissionId: Scalars['ID']['input'];
}>;


export type SubmissionsByIdQuery = { __typename?: 'RootQuery', submissions: { __typename?: 'SubmissionQuery', byId: { __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null } } };

export type SubmissionByIdWithSubmittedBuildQueryVariables = Exact<{
  submissionId: Scalars['ID']['input'];
}>;


export type SubmissionByIdWithSubmittedBuildQuery = { __typename?: 'RootQuery', submissions: { __typename?: 'SubmissionQuery', byId: { __typename?: 'Submission', id: string, createdAt: any, completedAt?: any | null, canRetry: boolean, maxRetryTimeMinutes: number, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, submittedBuild?: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
          | { __typename: 'PartnerActor', id: string, displayName: string }
          | { __typename: 'Robot', id: string, displayName: string }
          | { __typename: 'SSOUser', id: string, displayName: string }
          | { __typename: 'User', id: string, displayName: string }
         | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } | null, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null } } };

export type GetAllSubmissionsForAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  offset: Scalars['Int']['input'];
  limit: Scalars['Int']['input'];
  status?: InputMaybe<SubmissionStatus>;
  platform?: InputMaybe<AppPlatform>;
}>;


export type GetAllSubmissionsForAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, submissions: Array<{ __typename?: 'Submission', id: string, createdAt: any, completedAt?: any | null, canRetry: boolean, maxRetryTimeMinutes: number, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, submittedBuild?: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
            | { __typename: 'PartnerActor', id: string, displayName: string }
            | { __typename: 'Robot', id: string, displayName: string }
            | { __typename: 'SSOUser', id: string, displayName: string }
            | { __typename: 'User', id: string, displayName: string }
           | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } | null, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null }> } } };

export type GetProjectStatusSubmissionsQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  offset: Scalars['Int']['input'];
  limit: Scalars['Int']['input'];
}>;


export type GetProjectStatusSubmissionsQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, submissions: Array<{ __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, createdAt: any, completedAt?: any | null, initiatingActor?:
          | { __typename?: 'PartnerActor', id: string, displayName: string }
          | { __typename?: 'Robot', id: string, displayName: string }
          | { __typename?: 'SSOUser', id: string, displayName: string }
          | { __typename?: 'User', id: string, displayName: string }
         | null, submittedBuild?: { __typename?: 'Build', id: string, appIdentifier?: string | null } | null, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null }> } } };

export type SupabaseConnectionByAccountIdQueryVariables = Exact<{
  accountId: Scalars['String']['input'];
}>;


export type SupabaseConnectionByAccountIdQuery = { __typename?: 'RootQuery', account: { __typename?: 'AccountQuery', byId: { __typename?: 'Account', id: string, supabaseConnection?: { __typename?: 'SupabaseConnection', id: string, supabaseOrganizationSlug: string, supabaseOrganizationName: string, createdAt: any, updatedAt: any } | null } } };

export type SupabaseProjectByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type SupabaseProjectByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, supabaseProject?: { __typename?: 'SupabaseProject', id: string, supabaseProjectRef: string, supabaseProjectName: string, supabaseProjectUrl: string, supabaseRegion: string, createdAt: any, updatedAt: any } | null } } };

export type SupabaseAdvisorLintsByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  security: Scalars['Boolean']['input'];
  performance: Scalars['Boolean']['input'];
}>;


export type SupabaseAdvisorLintsByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, supabaseProject?: { __typename?: 'SupabaseProject', id: string, supabaseProjectRef: string, supabaseProjectName: string, supabaseProjectUrl: string, supabaseRegion: string, createdAt: any, updatedAt: any, security?: Array<{ __typename?: 'SupabaseAdvisorLint', name: string, title: string, level: SupabaseAdvisorLintLevel, description: string, detail: string, entity?: string | null, remediation?: string | null, cacheKey: string }> | null, performance?: Array<{ __typename?: 'SupabaseAdvisorLint', name: string, title: string, level: SupabaseAdvisorLintLevel, description: string, detail: string, entity?: string | null, remediation?: string | null, cacheKey: string }> | null } | null } } };

export type ViewUpdateGroupInsightsQueryVariables = Exact<{
  groupId: Scalars['ID']['input'];
  timespan: InsightsTimespan;
}>;


export type ViewUpdateGroupInsightsQuery = { __typename?: 'RootQuery', updatesByGroup: Array<{ __typename?: 'Update', id: string, platform: string, insights: { __typename?: 'UpdateInsights', id: string, totalUniqueUsers: number, cumulativeAverageMetrics: { __typename?: 'CumulativeAverageMetrics', launchAssetCount: number, averageUpdatePayloadBytes: number }, cumulativeMetrics: { __typename?: 'CumulativeMetrics', metricsAtLastTimestamp: { __typename?: 'CumulativeMetricsTotals', totalInstalls: number, totalFailedInstalls: number }, data: { __typename?: 'UpdatesMetricsData', labels: Array<string>, installsDataset: { __typename?: 'CumulativeUpdatesDataset', id: string, label: string, cumulative: Array<number>, difference: Array<number> }, failedInstallsDataset: { __typename?: 'CumulativeUpdatesDataset', id: string, label: string, cumulative: Array<number>, difference: Array<number> } } } } }> };

export type ViewUpdatesByGroupQueryVariables = Exact<{
  groupId: Scalars['ID']['input'];
}>;


export type ViewUpdatesByGroupQuery = { __typename?: 'RootQuery', updatesByGroup: Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
      | { __typename: 'PartnerActor', username: string, id: string }
      | { __typename: 'Robot', firstName?: string | null, id: string }
      | { __typename: 'SSOUser', username: string, id: string }
      | { __typename: 'User', username: string, id: string }
     | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }> };

export type ViewUpdatesByGroupWithFileUrlsQueryVariables = Exact<{
  groupId: Scalars['ID']['input'];
}>;


export type ViewUpdatesByGroupWithFileUrlsQuery = { __typename?: 'RootQuery', updatesByGroup: Array<{ __typename?: 'Update', id: string, assetMapUrl?: string | null, sourceMapUrl?: string | null, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
      | { __typename: 'PartnerActor', username: string, id: string }
      | { __typename: 'Robot', firstName?: string | null, id: string }
      | { __typename: 'SSOUser', username: string, id: string }
      | { __typename: 'User', username: string, id: string }
     | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }> };

export type ViewUpdateGroupsOnBranchQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  branchName: Scalars['String']['input'];
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
  filter?: InputMaybe<UpdatesFilter>;
}>;


export type ViewUpdateGroupsOnBranchQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateBranchByName?: { __typename?: 'UpdateBranch', id: string, updateGroups: Array<Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
            | { __typename: 'PartnerActor', username: string, id: string }
            | { __typename: 'Robot', firstName?: string | null, id: string }
            | { __typename: 'SSOUser', username: string, id: string }
            | { __typename: 'User', username: string, id: string }
           | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }>> } | null } } };

export type ViewUpdateGroupsPaginatedOnBranchQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  branchName: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<UpdatesFilterV2>;
}>;


export type ViewUpdateGroupsPaginatedOnBranchQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateBranchByName?: { __typename?: 'UpdateBranch', id: string, updateGroupsPaginated: { __typename?: 'UpdateGroupsConnection', edges: Array<{ __typename?: 'UpdateGroupEdge', node: Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
                | { __typename: 'PartnerActor', username: string, id: string }
                | { __typename: 'Robot', firstName?: string | null, id: string }
                | { __typename: 'SSOUser', username: string, id: string }
                | { __typename: 'User', username: string, id: string }
               | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }> }> } } | null } } };

export type ViewUpdateGroupsOnAppQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  limit: Scalars['Int']['input'];
  offset: Scalars['Int']['input'];
  filter?: InputMaybe<UpdatesFilter>;
}>;


export type ViewUpdateGroupsOnAppQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, updateGroups: Array<Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
          | { __typename: 'PartnerActor', username: string, id: string }
          | { __typename: 'Robot', firstName?: string | null, id: string }
          | { __typename: 'SSOUser', username: string, id: string }
          | { __typename: 'User', username: string, id: string }
         | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }>> } } };

export type UpdateByIdQueryVariables = Exact<{
  updateId: Scalars['ID']['input'];
}>;


export type UpdateByIdQuery = { __typename?: 'RootQuery', updates: { __typename?: 'UpdateQuery', byId: { __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
        | { __typename: 'PartnerActor', username: string, id: string }
        | { __typename: 'Robot', firstName?: string | null, id: string }
        | { __typename: 'SSOUser', username: string, id: string }
        | { __typename: 'User', username: string, id: string }
       | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null } } };

export type UserPreferenceByKeyQueryVariables = Exact<{
  key: Scalars['String']['input'];
}>;


export type UserPreferenceByKeyQuery = { __typename?: 'RootQuery', userPreference: { __typename?: 'UserPreferenceQuery', get?: { __typename?: 'UserPreference', id: string, key: string, value: any } | null } };

export type CurrentUserQueryVariables = Exact<{ [key: string]: never; }>;


export type CurrentUserQuery = { __typename?: 'RootQuery', meActor?:
    | { __typename: 'PartnerActor', id: string, username: string, featureGates: any, isExpoAdmin: boolean, primaryAccount: { __typename?: 'Account', id: string }, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> }
    | { __typename: 'Robot', id: string, firstName?: string | null, featureGates: any, isExpoAdmin: boolean, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> }
    | { __typename: 'SSOUser', id: string, username: string, featureGates: any, isExpoAdmin: boolean, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> }
    | { __typename: 'User', id: string, email: string, username: string, featureGates: any, isExpoAdmin: boolean, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> }
   | null };

export type CurrentUserWithPrimaryAccountQueryVariables = Exact<{ [key: string]: never; }>;


export type CurrentUserWithPrimaryAccountQuery = { __typename?: 'RootQuery', meActor?:
    | { __typename: 'PartnerActor', id: string }
    | { __typename: 'Robot', id: string }
    | { __typename: 'SSOUser', id: string, primaryAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } } }
    | { __typename: 'User', id: string, primaryAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } } }
   | null };

export type WebhooksByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  webhookFilter?: InputMaybe<WebhookFilter>;
}>;


export type WebhooksByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, webhooks: Array<{ __typename?: 'Webhook', id: string, event: WebhookType, url: string, createdAt: any, updatedAt: any }> } } };

export type WebhookByIdQueryVariables = Exact<{
  webhookId: Scalars['ID']['input'];
}>;


export type WebhookByIdQuery = { __typename?: 'RootQuery', webhook: { __typename?: 'WebhookQuery', byId: { __typename?: 'Webhook', id: string, event: WebhookType, url: string, createdAt: any, updatedAt: any } } };

export type WorkflowDeviceTestCaseInsightsByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  timespan: WorkflowDeviceTestCaseInsightsTimespanInput;
  filters?: InputMaybe<WorkflowDeviceTestCaseInsightsFiltersInput>;
  granularity: WorkflowDeviceTestCaseInsightsTimeSeriesGranularity;
  sortField?: InputMaybe<WorkflowDeviceTestCaseStatSortField>;
  sortDirection?: InputMaybe<WorkflowDeviceTestCaseSortDirection>;
  search?: InputMaybe<Scalars['String']['input']>;
  first: Scalars['Int']['input'];
}>;


export type WorkflowDeviceTestCaseInsightsByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, fullName: string, workflowDeviceTestCaseInsights: { __typename?: 'WorkflowDeviceTestCaseInsights', totals: { __typename?: 'WorkflowDeviceTestCaseInsightsTotals', totalRuns: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number, previousValue: number }, passedCleanCount: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number, previousValue: number }, flakyCount: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number, previousValue: number }, distinctFlakyTestCount: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number, previousValue: number }, avgDurationMs: { __typename?: 'WorkflowDeviceTestCaseInsightsNullableMetric', currentValue?: number | null, previousValue?: number | null }, platforms: Array<{ __typename?: 'WorkflowDeviceTestCasePlatformTotals', platform?: AppPlatform | null, totalRuns: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number, previousValue: number }, distinctTestCount: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number, previousValue: number } }> }, timeSeries: Array<{ __typename?: 'WorkflowDeviceTestCaseInsightsBucket', bucketStartAt: any, passedClean: number, flaky: number, failed: number }>, tests: { __typename?: 'WorkflowDeviceTestCaseStatConnection', totalCount: number, edges: Array<{ __typename?: 'WorkflowDeviceTestCaseStatEdge', node: { __typename?: 'WorkflowDeviceTestCaseStat', path: string, name: string, totalRuns: number, passedCleanCount: number, flakyCount: number, failedCount: number, p90DurationMs?: number | null, lastRunAt: any, lastRunStatus: WorkflowDeviceTestCaseStatus, lastRunIsFlaky: boolean } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean } } } } } };

export type WorkflowDeviceTestCaseHistoryByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  path: Scalars['String']['input'];
  timespan: WorkflowDeviceTestCaseInsightsTimespanInput;
  filters?: InputMaybe<WorkflowDeviceTestCaseHistoryFiltersInput>;
  granularity: WorkflowDeviceTestCaseInsightsTimeSeriesGranularity;
  errorPatternsFirst: Scalars['Int']['input'];
  recentRunsFirst: Scalars['Int']['input'];
}>;


export type WorkflowDeviceTestCaseHistoryByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, fullName: string, workflowDeviceTestCaseHistory: { __typename?: 'WorkflowDeviceTestCaseHistory', totals: { __typename?: 'WorkflowDeviceTestCaseInsightsTotals', totalRuns: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number }, passedCleanCount: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number }, flakyCount: { __typename?: 'WorkflowDeviceTestCaseInsightsMetric', currentValue: number }, p90DurationMs: { __typename?: 'WorkflowDeviceTestCaseInsightsNullableMetric', currentValue?: number | null } }, timeSeries: Array<{ __typename?: 'WorkflowDeviceTestCaseInsightsBucket', bucketStartAt: any, passedClean: number, flaky: number, failed: number }>, errorPatterns: Array<{ __typename?: 'WorkflowDeviceTestCaseErrorPattern', sampleMessage: string, count: number }>, recentRuns: { __typename?: 'WorkflowDeviceTestCaseRecentRunConnection', totalCount: number, edges: Array<{ __typename?: 'WorkflowDeviceTestCaseRecentRunEdge', node: { __typename?: 'WorkflowDeviceTestCaseRecentRun', id: string, status: WorkflowDeviceTestCaseStatus, durationMs?: number | null, isFlaky: boolean, createdAt: any, workflowRunId: string, workflowRunName: string, gitRef?: string | null, commitSha?: string | null } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean } } } } } };

export type WorkflowJobByIdQueryVariables = Exact<{
  workflowJobId: Scalars['ID']['input'];
}>;


export type WorkflowJobByIdQuery = { __typename?: 'RootQuery', workflowJobs: { __typename?: 'WorkflowJobQuery', byId: { __typename?: 'WorkflowJob', id: string, key: string, name: string, status: WorkflowJobStatus, type: WorkflowJobType, outputs: any, createdAt: any, updatedAt: any, workflowRun: { __typename?: 'WorkflowRun', id: string }, turtleJobRun?: { __typename?: 'JobRun', id: string, logFileUrls: Array<string>, artifacts: Array<{ __typename?: 'WorkflowArtifact', id: string, name: string, contentType?: string | null, fileSizeBytes?: number | null, filename: string, downloadUrl?: string | null }>, errors: Array<{ __typename?: 'JobRunError', errorCode: string, message: string }> } | null, turtleBuild?: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
          | { __typename: 'PartnerActor', id: string, displayName: string }
          | { __typename: 'Robot', id: string, displayName: string }
          | { __typename: 'SSOUser', id: string, displayName: string }
          | { __typename: 'User', id: string, displayName: string }
         | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } | null, errors: Array<{ __typename?: 'WorkflowJobError', title: string, message: string }> } } };

export type WorkflowJobSshPollQueryVariables = Exact<{
  workflowJobId: Scalars['ID']['input'];
}>;


export type WorkflowJobSshPollQuery = { __typename?: 'RootQuery', workflowJobs: { __typename?: 'WorkflowJobQuery', byId: { __typename?: 'WorkflowJob', id: string, status: WorkflowJobStatus, workflowRun: { __typename?: 'WorkflowRun', id: string, sshSettings?: { __typename?: 'WorkflowRunSshSettings', idleTimeoutSeconds: number } | null }, turtleJobRun?: { __typename?: 'JobRun', id: string, sshSession?: { __typename?: 'TurtleSshSession', id: string, connectionConfig: { __typename?: 'TurtleSshConnectionConfig', host: string, secret: string, reconnecting: boolean } } | null } | null, turtleBuild?: { __typename?: 'Build', id: string, sshSession?: { __typename?: 'TurtleSshSession', id: string, connectionConfig: { __typename?: 'TurtleSshConnectionConfig', host: string, secret: string, reconnecting: boolean } } | null } | null } } };

export type BuildSshPollQueryVariables = Exact<{
  buildId: Scalars['ID']['input'];
}>;


export type BuildSshPollQuery = { __typename?: 'RootQuery', builds: { __typename?: 'BuildQuery', byId: { __typename?: 'Build', id: string, status: BuildStatus, sshSession?: { __typename?: 'TurtleSshSession', id: string, connectionConfig: { __typename?: 'TurtleSshConnectionConfig', host: string, secret: string, reconnecting: boolean } } | null } } };

export type JobRunSshPollQueryVariables = Exact<{
  jobRunId: Scalars['ID']['input'];
}>;


export type JobRunSshPollQuery = { __typename?: 'RootQuery', jobRun: { __typename?: 'JobRunQuery', byId: { __typename?: 'JobRun', id: string, status: JobRunStatus, sshSession?: { __typename?: 'TurtleSshSession', id: string, connectionConfig: { __typename?: 'TurtleSshConnectionConfig', host: string, secret: string, reconnecting: boolean } } | null } } };

export type ExpoGoSupportedSdkVersionsQueryVariables = Exact<{ [key: string]: never; }>;


export type ExpoGoSupportedSdkVersionsQuery = { __typename?: 'RootQuery', expoGoBuild: { __typename?: 'ExpoGoBuildQuery', supportedSdkVersions: Array<{ __typename?: 'ExpoGoSdkVersion', sdkVersion: string, isLatest: boolean, isBeta: boolean, isDeprecated: boolean, sourceIpaUrl: string }> } };

export type ExpoGoRepackConfigurationQueryVariables = Exact<{
  input: ExpoGoRepackInput;
}>;


export type ExpoGoRepackConfigurationQuery = { __typename?: 'RootQuery', expoGoBuild: { __typename?: 'ExpoGoBuildQuery', repackConfiguration: { __typename?: 'ExpoGoProjectConfiguration', sdkVersion: string, files: Array<{ __typename?: 'ExpoGoProjectFile', fileName: string, fileContents: string }> } } };

export type WorkflowRunByIdQueryVariables = Exact<{
  workflowRunId: Scalars['ID']['input'];
}>;


export type WorkflowRunByIdQuery = { __typename?: 'RootQuery', workflowRuns: { __typename?: 'WorkflowRunQuery', byId: { __typename?: 'WorkflowRun', id: string, status: WorkflowRunStatus } } };

export type WorkflowRunByIdWithJobsQueryVariables = Exact<{
  workflowRunId: Scalars['ID']['input'];
}>;


export type WorkflowRunByIdWithJobsQuery = { __typename?: 'RootQuery', workflowRuns: { __typename?: 'WorkflowRunQuery', byId: { __typename?: 'WorkflowRun', id: string, status: WorkflowRunStatus, gitCommitMessage?: string | null, gitCommitHash?: string | null, requestedGitRef?: string | null, pullRequestNumber?: number | null, triggeringLabelName?: string | null, triggerEventType: WorkflowRunTriggerEventType, triggeringSchedule?: string | null, createdAt: any, updatedAt: any, finalizedAt?: any | null, blockingWorkflowRun?: { __typename?: 'WorkflowRun', id: string, name: string, status: WorkflowRunStatus } | null, workflow: { __typename?: 'Workflow', id: string, name?: string | null, fileName: string, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } } }, jobs: Array<{ __typename?: 'WorkflowJob', id: string, key: string, name: string, status: WorkflowJobStatus, type: WorkflowJobType, outputs: any, createdAt: any, updatedAt: any, workflowRun: { __typename?: 'WorkflowRun', id: string }, turtleJobRun?: { __typename?: 'JobRun', id: string, logFileUrls: Array<string>, artifacts: Array<{ __typename?: 'WorkflowArtifact', id: string, name: string, contentType?: string | null, fileSizeBytes?: number | null, filename: string, downloadUrl?: string | null }>, errors: Array<{ __typename?: 'JobRunError', errorCode: string, message: string }> } | null, turtleBuild?: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
            | { __typename: 'PartnerActor', id: string, displayName: string }
            | { __typename: 'Robot', id: string, displayName: string }
            | { __typename: 'SSOUser', id: string, displayName: string }
            | { __typename: 'User', id: string, displayName: string }
           | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } | null, errors: Array<{ __typename?: 'WorkflowJobError', title: string, message: string }> }>, actor?:
        | { __typename: 'PartnerActor', id: string }
        | { __typename: 'Robot', firstName?: string | null, id: string }
        | { __typename: 'SSOUser', username: string, id: string }
        | { __typename: 'User', username: string, id: string }
       | null, errors: Array<{ __typename?: 'WorkflowRunError', title?: string | null, message: string }> } } };

export type WorkflowRunsForAppIdFileNameAndStatusQueryVariables = Exact<{
  appId: Scalars['ID']['input'];
  fileName: Scalars['String']['input'];
  status?: InputMaybe<WorkflowRunStatus>;
  limit: Scalars['Int']['input'];
}>;


export type WorkflowRunsForAppIdFileNameAndStatusQuery = { __typename?: 'RootQuery', workflows: { __typename?: 'WorkflowQuery', byAppIdAndFileName: { __typename?: 'Workflow', id: string, runs: { __typename?: 'WorkflowRunsConnection', edges: Array<{ __typename?: 'WorkflowRunEdge', node: { __typename?: 'WorkflowRun', id: string, status: WorkflowRunStatus, gitCommitMessage?: string | null, gitCommitHash?: string | null, requestedGitRef?: string | null, pullRequestNumber?: number | null, triggeringLabelName?: string | null, triggerEventType: WorkflowRunTriggerEventType, triggeringSchedule?: string | null, createdAt: any, updatedAt: any, finalizedAt?: any | null, actor?:
              | { __typename: 'PartnerActor', id: string }
              | { __typename: 'Robot', firstName?: string | null, id: string }
              | { __typename: 'SSOUser', username: string, id: string }
              | { __typename: 'User', username: string, id: string }
             | null, errors: Array<{ __typename?: 'WorkflowRunError', title?: string | null, message: string }>, workflow: { __typename?: 'Workflow', id: string, name?: string | null, fileName: string } } }> } } } };

export type WorkflowsInsightsByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  timespan: WorkflowsInsightsTimespanInput;
  filters?: InputMaybe<WorkflowsInsightsFiltersInput>;
  granularity: WorkflowsInsightsRunsOverTimeGranularity;
  first: Scalars['Int']['input'];
}>;


export type WorkflowsInsightsByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, fullName: string, workflows: Array<{ __typename?: 'Workflow', id: string, fileName: string }>, workflowsInsights: { __typename?: 'AppWorkflowsInsights', overviewMetrics: { __typename?: 'WorkflowsInsightsOverviewMetrics', totalRuns: { __typename?: 'WorkflowsInsightsMetric', currentValue: number, previousValue: number }, successfulRuns: { __typename?: 'WorkflowsInsightsMetric', currentValue: number, previousValue: number }, failedRuns: { __typename?: 'WorkflowsInsightsMetric', currentValue: number, previousValue: number }, activeWorkflows: { __typename?: 'WorkflowsInsightsMetric', currentValue: number, previousValue: number }, avgDurationMs: { __typename?: 'WorkflowsInsightsNullableMetric', currentValue?: number | null, previousValue?: number | null }, p75DurationMs: { __typename?: 'WorkflowsInsightsNullableMetric', currentValue?: number | null, previousValue?: number | null } }, runsOverTime: { __typename?: 'WorkflowsInsightsRunsOverTimeData', lineChart: { __typename?: 'LineChartData', labels: Array<string>, datasets: Array<{ __typename?: 'LineDataset', id: string, data: Array<number | null> }> } }, workflows: { __typename?: 'WorkflowsInsightsWorkflowConnection', edges: Array<{ __typename?: 'WorkflowsInsightsWorkflowEdge', node: { __typename?: 'WorkflowsInsightsWorkflowNode', workflowId: string, name: string, totalRuns: number, successfulRuns: number, failedRuns: number, canceledRuns: number, avgDurationMs?: number | null, p75DurationMs?: number | null, lastRunAt: any } }>, pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean } } } } } };

export type AccountFragment = { __typename?: 'Account', id: string, name: string, ownerUserActor?:
    | { __typename?: 'SSOUser', id: string, username: string }
    | { __typename?: 'User', id: string, username: string }
   | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } };

export type InvoiceLineItemFragment = { __typename?: 'InvoiceLineItem', id: string, description: string, amount: number, period: { __typename?: 'InvoicePeriod', start: any, end: any } };

export type InvoiceFragment = { __typename?: 'Invoice', id: string, total: number, lineItems: Array<{ __typename?: 'InvoiceLineItem', id: string, description: string, amount: number, period: { __typename?: 'InvoicePeriod', start: any, end: any } }> };

export type ConcurrenciesFragment = { __typename?: 'Concurrencies', total: number, android: number, ios: number };

export type AddonDetailsFragment = { __typename?: 'AddonDetails', id: string, name: string, quantity?: number | null };

export type SubscriptionDetailsFragment = { __typename?: 'SubscriptionDetails', id: string, name?: string | null, status?: string | null, nextInvoice?: any | null, nextInvoiceAmountDueCents?: number | null, recurringCents?: number | null, price: number, concurrencies?: { __typename?: 'Concurrencies', total: number, android: number, ios: number } | null, addons: Array<{ __typename?: 'AddonDetails', id: string, name: string, quantity?: number | null }>, upcomingInvoice?: { __typename?: 'Invoice', id: string, total: number, lineItems: Array<{ __typename?: 'InvoiceLineItem', id: string, description: string, amount: number, period: { __typename?: 'InvoicePeriod', start: any, end: any } }> } | null };

export type BillingPeriodFragment = { __typename?: 'BillingPeriod', id: string, start: any, end: any, anchor: any };

export type EstimatedUsagePlatformBreakdownFragment = { __typename?: 'EstimatedUsagePlatformBreakdown', ios: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number }, android: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number } };

export type EstimatedUsageFragment = { __typename?: 'EstimatedUsage', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, platformBreakdown?: { __typename?: 'EstimatedUsagePlatformBreakdown', ios: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number }, android: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number } } | null, jobTypeBreakdown?: { __typename?: 'EstimatedUsageJobTypeBreakdown', workflows: number, simulator: number, other: number } | null };

export type EstimatedOverageAndCostFragment = { __typename?: 'EstimatedOverageAndCost', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, totalCost: number, metadata?: { __typename?: 'AccountUsageEASBuildMetadata', billingResourceClass?: EasBuildBillingResourceClass | null, platform?: AppPlatform | null } | null };

export type UsageMetricTotalFragment = { __typename?: 'UsageMetricTotal', id: string, totalCost: number, billingPeriod: { __typename?: 'BillingPeriod', id: string, start: any, end: any, anchor: any }, planMetrics: Array<{ __typename?: 'EstimatedUsage', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, platformBreakdown?: { __typename?: 'EstimatedUsagePlatformBreakdown', ios: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number }, android: { __typename?: 'EstimatedUsagePlatformDetail', value: number, limit: number } } | null, jobTypeBreakdown?: { __typename?: 'EstimatedUsageJobTypeBreakdown', workflows: number, simulator: number, other: number } | null }>, overageMetrics: Array<{ __typename?: 'EstimatedOverageAndCost', id: string, service: EasService, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number, limit: number, totalCost: number, metadata?: { __typename?: 'AccountUsageEASBuildMetadata', billingResourceClass?: EasBuildBillingResourceClass | null, platform?: AppPlatform | null } | null }> };

export type AccountUsageMetricFragment = { __typename?: 'AccountUsageMetric', id: string, serviceMetric: EasServiceMetric, metricType: UsageMetricType, value: number };

type MeActorFragment_PartnerActor = { __typename: 'PartnerActor', username: string, id: string, featureGates: any, isExpoAdmin: boolean, primaryAccount: { __typename?: 'Account', id: string }, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
      | { __typename?: 'SSOUser', id: string, username: string }
      | { __typename?: 'User', id: string, username: string }
     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> };

type MeActorFragment_Robot = { __typename: 'Robot', firstName?: string | null, id: string, featureGates: any, isExpoAdmin: boolean, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
      | { __typename?: 'SSOUser', id: string, username: string }
      | { __typename?: 'User', id: string, username: string }
     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> };

type MeActorFragment_SsoUser = { __typename: 'SSOUser', username: string, id: string, featureGates: any, isExpoAdmin: boolean, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
      | { __typename?: 'SSOUser', id: string, username: string }
      | { __typename?: 'User', id: string, username: string }
     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> };

type MeActorFragment_User = { __typename: 'User', email: string, username: string, id: string, featureGates: any, isExpoAdmin: boolean, accounts: Array<{ __typename?: 'Account', id: string, name: string, ownerUserActor?:
      | { __typename?: 'SSOUser', id: string, username: string }
      | { __typename?: 'User', id: string, username: string }
     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }> };

export type MeActorFragment =
  | MeActorFragment_PartnerActor
  | MeActorFragment_Robot
  | MeActorFragment_SsoUser
  | MeActorFragment_User
;

export type AppFragment = { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
      | { __typename?: 'SSOUser', id: string, username: string }
      | { __typename?: 'User', id: string, username: string }
     | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null };

export type AuditLogFragment = { __typename?: 'AuditLog', id: string, createdAt: any, websiteMessage: string, targetEntityTypePublicName: string, targetEntityMutationType: TargetEntityMutationType, actor?:
    | { __typename?: 'PartnerActor', id: string, displayName: string }
    | { __typename?: 'Robot', id: string, displayName: string }
    | { __typename?: 'SSOUser', id: string, displayName: string }
    | { __typename?: 'User', id: string, displayName: string }
   | null };

export type BackgroundJobReceiptDataFragment = { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any };

export type BuildFragment = { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
    | { __typename: 'PartnerActor', id: string, displayName: string }
    | { __typename: 'Robot', id: string, displayName: string }
    | { __typename: 'SSOUser', id: string, displayName: string }
    | { __typename: 'User', id: string, displayName: string }
   | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null };

export type BuildWithSubmissionsFragment = { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, submissionsPaginated: { __typename?: 'BuildSubmissionsConnection', edges: Array<{ __typename?: 'BuildSubmissionEdge', node: { __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null } }> }, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
    | { __typename: 'PartnerActor', id: string, displayName: string }
    | { __typename: 'Robot', id: string, displayName: string }
    | { __typename: 'SSOUser', id: string, displayName: string }
    | { __typename: 'User', id: string, displayName: string }
   | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null };

export type BuildWithFingerprintFragment = { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, builds: { __typename?: 'AppBuildsConnection', edges: Array<{ __typename?: 'AppBuildEdge', node: { __typename?: 'Build', platform: AppPlatform, id: string } }> }, updates: { __typename?: 'AppUpdatesConnection', edges: Array<{ __typename?: 'AppUpdateEdge', node: { __typename?: 'Update', id: string, platform: string } }> } } | null, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, initiatingActor?:
    | { __typename: 'PartnerActor', id: string, displayName: string }
    | { __typename: 'Robot', id: string, displayName: string }
    | { __typename: 'SSOUser', id: string, displayName: string }
    | { __typename: 'User', id: string, displayName: string }
   | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null };

export type ConvexTeamConnectionFragment = { __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null };

export type ConvexProjectFragment = { __typename?: 'ConvexProject', id: string, convexProjectIdentifier: string, convexProjectName: string, convexProjectSlug: string, createdAt: any, updatedAt: any, convexTeamConnection: { __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null } };

export type SetupConvexProjectResultFragment = { __typename?: 'SetupConvexProjectResult', convexDeploymentName: string, convexDeploymentUrl: string, deployKey: string, convexProject: { __typename?: 'ConvexProject', id: string, convexProjectIdentifier: string, convexProjectName: string, convexProjectSlug: string, createdAt: any, updatedAt: any, convexTeamConnection: { __typename?: 'ConvexTeamConnection', id: string, convexTeamIdentifier: string, convexTeamName: string, convexTeamSlug: string, hasBeenClaimed: boolean, createdAt: any, updatedAt: any, invitedAt?: any | null, invitedEmail?: string | null } } };

export type EnvironmentSecretFragment = { __typename?: 'EnvironmentSecret', id: string, name: string, type: EnvironmentSecretType, createdAt: any };

export type EnvironmentVariableFragment = { __typename?: 'EnvironmentVariable', id: string, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility?: EnvironmentVariableVisibility | null, type: EnvironmentSecretType };

export type EnvironmentVariableWithSecretFragment = { __typename?: 'EnvironmentVariableWithSecret', id: string, name: string, value?: string | null, environments?: Array<any> | null, createdAt: any, updatedAt: any, scope: EnvironmentVariableScope, visibility: EnvironmentVariableVisibility, type: EnvironmentSecretType };

export type FingerprintFragment = { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, builds: { __typename?: 'AppBuildsConnection', edges: Array<{ __typename?: 'AppBuildEdge', node: { __typename?: 'Build', platform: AppPlatform, id: string } }> }, updates: { __typename?: 'AppUpdatesConnection', edges: Array<{ __typename?: 'AppUpdateEdge', node: { __typename?: 'Update', id: string, platform: string } }> } };

export type AppObserveUserEventFragment = { __typename?: 'AppObserveUserEvent', id: string, name: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> };

export type AppObserveErrorFragment = { __typename?: 'AppObserveError', id: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, type?: string | null, message?: string | null, source?: string | null, fingerprint?: string | null, isFatal?: boolean | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> };

export type AppObserveErrorOccurrenceFragment = { __typename?: 'AppObserveError', id: string, timestamp: any, sessionId?: string | null, severityNumber?: number | null, severityText?: string | null, type?: string | null, message?: string | null, source?: string | null, fingerprint?: string | null, isFatal?: boolean | null, stacktrace?: string | null, body?: string | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> };

export type AppObserveMetricFragment = { __typename?: 'AppObserveMetric', id: string, name: string, value: number, timestamp: any, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, deviceModel: string, deviceOs: string, deviceOsVersion: string, countryCode?: string | null, sessionId?: string | null, easClientId: string, customParams?: any | null, routeName?: string | null };

export type AppObserveErrorGroupFragment = { __typename?: 'AppObserveErrorGroup', fingerprint: string, exceptionType?: string | null, exceptionMessage?: string | null, errorSource?: string | null, severity: AppObserveErrorSeverity, isFatal: boolean, eventCount: number, uniqueUserCount: number, affectedSessionCount: number, firstSeenAt: any, lastSeenAt: any, platforms: Array<string> };

export type AppObserveAppVersionFragment = { __typename?: 'AppObserveAppVersion', appVersion: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number, buildNumbers: Array<{ __typename?: 'AppObserveAppBuildNumber', appBuildNumber: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number, easBuilds: Array<{ __typename?: 'AppObserveAppEasBuild', easBuildId: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number }> }>, updates: Array<{ __typename?: 'AppObserveAppUpdate', appUpdateId: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number, easBuilds: Array<{ __typename?: 'AppObserveAppEasBuild', easBuildId: string, firstSeenAt: any, eventCount: number, uniqueUserCount: number }> }>, metrics: Array<{ __typename?: 'AppObserveAppVersionMetric', metricName: string, eventCount: number, statistics: { __typename?: 'AppObserveVersionMarkerStatistics', min?: number | null, max?: number | null, median?: number | null, average?: number | null, p80?: number | null, p90?: number | null, p99?: number | null } }> };

export type AppObserveSpanFragment = { __typename?: 'AppObserveSpan', id: string, traceId: string, spanId: string, parentSpanId?: string | null, name: string, kind: AppObserveSpanKind, startTimestamp: any, endTimestamp: any, durationMs: number, statusCode: AppObserveSpanStatusCode, statusMessage?: string | null, sessionId?: string | null, droppedAttributesCount: number, droppedEventsCount: number, droppedLinksCount: number, ingestedAt?: any | null, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, environment?: string | null, easClientId: string, countryCode?: string | null, http?: { __typename?: 'AppObserveSpanHttp', method?: string | null, statusCode?: number | null, urlHost?: string | null, urlFull?: string | null, protocolVersion?: string | null, requestSize?: number | null, responseSize?: number | null, errorType?: string | null } | null, attributes: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }>, events: Array<{ __typename?: 'AppObserveSpanEvent', name: string, timestamp: any, attributes: any }> };

export type AppObserveFeedbackReportFragment = { __typename?: 'AppObserveFeedbackReport', id: string, feedbackId: string, message?: string | null, rating?: number | null, status: AppObserveFeedbackReportStatus, reviewedAt?: any | null, reviewNotes?: string | null, doneAt?: any | null, doneNotes?: string | null, timestamp: any, ingestedAt?: any | null, sessionId?: string | null, appIdentifier: string, appVersion: string, appBuildNumber: string, appUpdateId?: string | null, appEasBuildId?: string | null, expoSdkVersion?: string | null, reactNativeVersion?: string | null, clientVersion?: string | null, deviceOs: string, deviceOsVersion: string, deviceModel: string, deviceLanguageTag?: string | null, environment?: string | null, easClientId: string, countryCode?: string | null, ratingScale?: { __typename?: 'AppObserveFeedbackRatingScale', min: number, max: number } | null, reviewedBy?:
    | { __typename: 'PartnerActor', id: string, displayName: string }
    | { __typename: 'Robot', id: string, displayName: string }
    | { __typename: 'SSOUser', id: string, displayName: string }
    | { __typename: 'User', id: string, displayName: string }
   | null, doneBy?:
    | { __typename: 'PartnerActor', id: string, displayName: string }
    | { __typename: 'Robot', id: string, displayName: string }
    | { __typename: 'SSOUser', id: string, displayName: string }
    | { __typename: 'User', id: string, displayName: string }
   | null, properties: Array<{ __typename?: 'AppObserveEventProperty', key: string, value: string, type: AppObservePropertyType }> };

export type PostHogOrganizationConnectionFragment = { __typename?: 'PostHogOrganizationConnection', id: string, posthogOrganizationIdentifier: string, posthogOrganizationName: string, posthogRegion: PostHogRegion, createdAt: any, updatedAt: any };

export type PostHogProjectFragment = { __typename?: 'PostHogProject', id: string, posthogProjectIdentifier: string, posthogProjectName: string, posthogProjectToken: string, posthogHost: string, createdAt: any, updatedAt: any, posthogOrganizationConnection: { __typename?: 'PostHogOrganizationConnection', id: string, posthogOrganizationIdentifier: string, posthogOrganizationName: string, posthogRegion: PostHogRegion, createdAt: any, updatedAt: any } };

export type RuntimeFragment = { __typename?: 'Runtime', id: string, version: string };

export type StatuspageServiceFragment = { __typename?: 'StatuspageService', id: string, name: StatuspageServiceName, status: StatuspageServiceStatus, incidents: Array<{ __typename?: 'StatuspageIncident', id: string, status: StatuspageIncidentStatus, name: string, impact: StatuspageIncidentImpact, shortlink: string }> };

export type SubmissionFragment = { __typename?: 'Submission', id: string, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null };

export type SubmissionWithSubmittedBuildFragment = { __typename?: 'Submission', id: string, createdAt: any, completedAt?: any | null, canRetry: boolean, maxRetryTimeMinutes: number, status: SubmissionStatus, platform: AppPlatform, logFiles: Array<string>, submittedBuild?: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
      | { __typename: 'PartnerActor', id: string, displayName: string }
      | { __typename: 'Robot', id: string, displayName: string }
      | { __typename: 'SSOUser', id: string, displayName: string }
      | { __typename: 'User', id: string, displayName: string }
     | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } | null, app: { __typename?: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, androidConfig?: { __typename?: 'AndroidSubmissionConfig', track: string, releaseStatus?: SubmissionAndroidReleaseStatus | null, rollout?: number | null } | null, iosConfig?: { __typename?: 'IosSubmissionConfig', ascAppIdentifier: string, appleIdUsername?: string | null } | null, error?: { __typename?: 'SubmissionError', errorCode?: string | null, message?: string | null } | null };

export type SupabaseConnectionFragment = { __typename?: 'SupabaseConnection', id: string, supabaseOrganizationSlug: string, supabaseOrganizationName: string, createdAt: any, updatedAt: any };

export type SupabaseProjectFragment = { __typename?: 'SupabaseProject', id: string, supabaseProjectRef: string, supabaseProjectName: string, supabaseProjectUrl: string, supabaseRegion: string, createdAt: any, updatedAt: any };

export type SupabaseAdvisorLintFragment = { __typename?: 'SupabaseAdvisorLint', name: string, title: string, level: SupabaseAdvisorLintLevel, description: string, detail: string, entity?: string | null, remediation?: string | null, cacheKey: string };

export type UpdateFragment = { __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
    | { __typename: 'PartnerActor', username: string, id: string }
    | { __typename: 'Robot', firstName?: string | null, id: string }
    | { __typename: 'SSOUser', username: string, id: string }
    | { __typename: 'User', username: string, id: string }
   | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null };

export type UpdateWithFileUrlsFragment = { __typename?: 'Update', id: string, assetMapUrl?: string | null, sourceMapUrl?: string | null, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
    | { __typename: 'PartnerActor', username: string, id: string }
    | { __typename: 'Robot', firstName?: string | null, id: string }
    | { __typename: 'SSOUser', username: string, id: string }
    | { __typename: 'User', username: string, id: string }
   | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null };

export type UpdateBranchFragment = { __typename?: 'UpdateBranch', id: string, name: string, updates: Array<{ __typename?: 'Update', id: string, group: string, message?: string | null, createdAt: any, platform: string, manifestFragment: string, isRollBackToEmbedded: boolean, manifestPermalink: string, gitCommitHash?: string | null, isGitWorkingTreeDirty: boolean, environment?: any | null, rolloutPercentage?: number | null, manifestHostOverride?: string | null, assetHostOverride?: string | null, runtime: { __typename?: 'Runtime', id: string, version: string }, actor?:
      | { __typename: 'PartnerActor', username: string, id: string }
      | { __typename: 'Robot', firstName?: string | null, id: string }
      | { __typename: 'SSOUser', username: string, id: string }
      | { __typename: 'User', username: string, id: string }
     | null, branch: { __typename?: 'UpdateBranch', id: string, name: string }, codeSigningInfo?: { __typename?: 'CodeSigningInfo', keyid: string, sig: string, alg: string } | null, rolloutControlUpdate?: { __typename?: 'Update', id: string, group: string } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string, debugInfoUrl?: string | null, source?: { __typename?: 'FingerprintSource', type: FingerprintSourceType, bucketKey: string, isDebugFingerprint?: boolean | null } | null } | null }> };

export type UpdateBranchBasicInfoFragment = { __typename?: 'UpdateBranch', id: string, name: string };

export type UpdateChannelBasicInfoFragment = { __typename?: 'UpdateChannel', id: string, name: string, branchMapping: string, isProtected: boolean };

export type WebhookFragment = { __typename?: 'Webhook', id: string, event: WebhookType, url: string, createdAt: any, updatedAt: any };

export type WorkflowFragment = { __typename?: 'Workflow', id: string, name?: string | null, fileName: string, createdAt: any, updatedAt: any, revisionsPaginated: { __typename?: 'WorkflowRevisionsConnection', edges: Array<{ __typename?: 'WorkflowRevisionEdge', node: { __typename?: 'WorkflowRevision', id: string, blobSha: string, commitSha?: string | null, createdAt: any, yamlConfig: string } }> } };

export type WorkflowJobFragment = { __typename?: 'WorkflowJob', id: string, key: string, name: string, status: WorkflowJobStatus, type: WorkflowJobType, outputs: any, createdAt: any, updatedAt: any, workflowRun: { __typename?: 'WorkflowRun', id: string }, turtleJobRun?: { __typename?: 'JobRun', id: string, logFileUrls: Array<string>, artifacts: Array<{ __typename?: 'WorkflowArtifact', id: string, name: string, contentType?: string | null, fileSizeBytes?: number | null, filename: string, downloadUrl?: string | null }>, errors: Array<{ __typename?: 'JobRunError', errorCode: string, message: string }> } | null, turtleBuild?: { __typename?: 'Build', id: string, status: BuildStatus, platform: AppPlatform, logFileUrls: Array<string>, distribution?: DistributionType | null, iosEnterpriseProvisioning?: BuildIosEnterpriseProvisioning | null, buildProfile?: string | null, appIdentifier?: string | null, sdkVersion?: string | null, appVersion?: string | null, appBuildVersion?: string | null, gitCommitHash?: string | null, gitCommitMessage?: string | null, priority: BuildPriority, createdAt: any, updatedAt: any, message?: string | null, completedAt?: any | null, expirationDate?: any | null, isForIosSimulator: boolean, error?: { __typename?: 'BuildError', errorCode: string, message: string, docsUrl?: string | null } | null, artifacts?: { __typename?: 'BuildArtifacts', buildUrl?: string | null, xcodeBuildLogsUrl?: string | null, applicationArchiveUrl?: string | null, buildArtifactsUrl?: string | null } | null, fingerprint?: { __typename?: 'Fingerprint', id: string, hash: string } | null, initiatingActor?:
      | { __typename: 'PartnerActor', id: string, displayName: string }
      | { __typename: 'Robot', id: string, displayName: string }
      | { __typename: 'SSOUser', id: string, displayName: string }
      | { __typename: 'User', id: string, displayName: string }
     | null, app: { __typename: 'App', id: string, name: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string } }, updateChannel?: { __typename?: 'UpdateChannel', id: string, name: string } | null, runtime?: { __typename?: 'Runtime', id: string, version: string } | null, metrics?: { __typename?: 'BuildMetrics', buildWaitTime?: number | null, buildQueueTime?: number | null, buildDuration?: number | null } | null } | null, errors: Array<{ __typename?: 'WorkflowJobError', title: string, message: string }> };

export type WorkflowRunFragment = { __typename?: 'WorkflowRun', id: string, status: WorkflowRunStatus, gitCommitMessage?: string | null, gitCommitHash?: string | null, requestedGitRef?: string | null, pullRequestNumber?: number | null, triggeringLabelName?: string | null, triggerEventType: WorkflowRunTriggerEventType, triggeringSchedule?: string | null, createdAt: any, updatedAt: any, finalizedAt?: any | null, actor?:
    | { __typename: 'PartnerActor', id: string }
    | { __typename: 'Robot', firstName?: string | null, id: string }
    | { __typename: 'SSOUser', username: string, id: string }
    | { __typename: 'User', username: string, id: string }
   | null, errors: Array<{ __typename?: 'WorkflowRunError', title?: string | null, message: string }>, workflow: { __typename?: 'Workflow', id: string, name?: string | null, fileName: string } };

export type AndroidAppBuildCredentialsFragment = { __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null };

export type CommonAndroidAppCredentialsFragment = { __typename?: 'AndroidAppCredentials', id: string, applicationIdentifier?: string | null, isLegacy: boolean, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
        | { __typename?: 'SSOUser', id: string, username: string }
        | { __typename?: 'User', id: string, username: string }
       | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, androidFcm?: { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
      | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
      | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
     } | null, googleServiceAccountKeyForFcmV1?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, googleServiceAccountKeyForSubmissions?: { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any } | null, androidAppBuildCredentialsList: Array<{ __typename?: 'AndroidAppBuildCredentials', id: string, isDefault: boolean, isLegacy: boolean, name: string, androidKeystore?: { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any } | null }> };

export type AndroidFcmFragment = { __typename?: 'AndroidFcm', id: string, credential: any, version: AndroidFcmVersion, createdAt: any, updatedAt: any, snippet:
    | { __typename?: 'FcmSnippetLegacy', firstFourCharacters: string, lastFourCharacters: string }
    | { __typename?: 'FcmSnippetV1', projectId: string, keyId: string, serviceAccountEmail: string, clientId?: string | null }
   };

export type AndroidKeystoreFragment = { __typename?: 'AndroidKeystore', id: string, type: AndroidKeystoreType, keystore: string, keystorePassword: string, keyAlias: string, keyPassword?: string | null, md5CertificateFingerprint?: string | null, sha1CertificateFingerprint?: string | null, sha256CertificateFingerprint?: string | null, createdAt: any, updatedAt: any };

export type AppStoreConnectApiKeyFragment = { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null };

export type AppleAppIdentifierFragment = { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string };

export type AppleDeviceFragment = { __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any };

export type AppleDeviceRegistrationRequestFragment = { __typename?: 'AppleDeviceRegistrationRequest', id: string };

export type AppleDistributionCertificateFragment = { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> };

export type AppleProvisioningProfileFragment = { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> };

export type AppleProvisioningProfileIdentifiersFragment = { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null };

export type ApplePushKeyFragment = { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
          | { __typename?: 'SSOUser', id: string, username: string }
          | { __typename?: 'User', id: string, username: string }
         | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> };

export type AppleTeamFragment = { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null };

export type GoogleServiceAccountKeyFragment = { __typename?: 'GoogleServiceAccountKey', id: string, projectIdentifier: string, privateKeyIdentifier: string, clientEmail: string, clientIdentifier: string, createdAt: any, updatedAt: any };

export type IosAppBuildCredentialsFragment = { __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
              | { __typename?: 'SSOUser', id: string, username: string }
              | { __typename?: 'User', id: string, username: string }
             | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null };

export type CommonIosAppCredentialsWithoutBuildCredentialsFragment = { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
        | { __typename?: 'SSOUser', id: string, username: string }
        | { __typename?: 'User', id: string, username: string }
       | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }, pushKey?: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } | null, appStoreConnectApiKeyForSubmissions?: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } | null };

export type CommonIosAppCredentialsFragment = { __typename?: 'IosAppCredentials', id: string, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosDistributionType: IosDistributionType, distributionCertificate?: { __typename?: 'AppleDistributionCertificate', id: string, certificateP12?: string | null, certificatePassword?: string | null, serialNumber: string, developerPortalIdentifier?: string | null, validityNotBefore: any, validityNotAfter: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppBuildCredentialsList: Array<{ __typename?: 'IosAppBuildCredentials', id: string, iosAppCredentials: { __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
                | { __typename?: 'SSOUser', id: string, username: string }
                | { __typename?: 'User', id: string, username: string }
               | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, developerPortalIdentifier?: string | null } | null }> } | null, provisioningProfile?: { __typename?: 'AppleProvisioningProfile', id: string, expiration: any, developerPortalIdentifier?: string | null, provisioningProfile?: string | null, updatedAt: any, status: string, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleDevices: Array<{ __typename?: 'AppleDevice', id: string, identifier: string, name?: string | null, model?: string | null, deviceClass?: AppleDeviceClass | null, createdAt: any }> } | null }>, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
        | { __typename?: 'SSOUser', id: string, username: string }
        | { __typename?: 'User', id: string, username: string }
       | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string }, pushKey?: { __typename?: 'ApplePushKey', id: string, keyIdentifier: string, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null, iosAppCredentialsList: Array<{ __typename?: 'IosAppCredentials', id: string, app: { __typename?: 'App', id: string, name: string, fullName: string, slug: string, ownerAccount: { __typename?: 'Account', id: string, name: string, ownerUserActor?:
            | { __typename?: 'SSOUser', id: string, username: string }
            | { __typename?: 'User', id: string, username: string }
           | null, viewerUserPermission2: { __typename?: 'ViewerUserPermission', permissions: Array<Permission>, effectivePermissions: Array<Permission> } }, githubRepository?: { __typename?: 'GitHubRepository', id: string, metadata: { __typename?: 'GitHubRepositoryMetadata', id: string, githubRepoOwnerName: string, githubRepoName: string } } | null }, appleAppIdentifier: { __typename?: 'AppleAppIdentifier', id: string, bundleIdentifier: string } }> } | null, appStoreConnectApiKeyForSubmissions?: { __typename?: 'AppStoreConnectApiKey', id: string, issuerIdentifier?: string | null, keyIdentifier: string, name?: string | null, roles?: Array<AppStoreConnectUserRole> | null, createdAt: any, updatedAt: any, appleTeam?: { __typename?: 'AppleTeam', id: string, appleTeamIdentifier: string, appleTeamName?: string | null } | null } | null };

export type ScheduleUpdateGroupDeletionMutationVariables = Exact<{
  group: Scalars['ID']['input'];
}>;


export type ScheduleUpdateGroupDeletionMutation = { __typename?: 'RootMutation', update: { __typename?: 'UpdateMutation', scheduleUpdateGroupDeletion: { __typename?: 'BackgroundJobReceipt', id: string, state: BackgroundJobState, tries: number, willRetry: boolean, resultId?: string | null, resultType: BackgroundJobResultType, resultData?: any | null, errorCode?: string | null, errorMessage?: string | null, createdAt: any, updatedAt: any } } };

export type MeUserActorQueryVariables = Exact<{ [key: string]: never; }>;


export type MeUserActorQuery = { __typename?: 'RootQuery', meUserActor?:
    | { __typename?: 'SSOUser', id: string, username: string }
    | { __typename?: 'User', id: string, username: string }
   | null };

export type WorkerDeploymentFragment = { __typename?: 'WorkerDeployment', id: string, url: string, deploymentIdentifier: any, deploymentDomain: string, createdAt: any };

export type WorkerDeploymentAliasFragment = { __typename?: 'WorkerDeploymentAlias', id: string, aliasName?: any | null, url: string };

export type CreateDeploymentUrlMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  deploymentIdentifier?: InputMaybe<Scalars['ID']['input']>;
}>;


export type CreateDeploymentUrlMutation = { __typename?: 'RootMutation', deployments: { __typename?: 'DeploymentsMutation', createSignedDeploymentUrl: { __typename?: 'DeploymentSignedUrlResult', pendingWorkerDeploymentId: string, deploymentIdentifier: string, url: string } } };

export type AssignDevDomainNameMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  name: Scalars['DevDomainName']['input'];
}>;


export type AssignDevDomainNameMutation = { __typename?: 'RootMutation', devDomainName: { __typename?: 'AppDevDomainNameMutation', assignDevDomainName: { __typename?: 'AppDevDomainName', id: string, name: any } } };

export type AssignAliasMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  deploymentId: Scalars['ID']['input'];
  aliasName?: InputMaybe<Scalars['WorkerDeploymentIdentifier']['input']>;
}>;


export type AssignAliasMutation = { __typename?: 'RootMutation', deployments: { __typename?: 'DeploymentsMutation', assignAlias: { __typename?: 'WorkerDeploymentAlias', id: string, aliasName?: any | null, url: string, workerDeployment: { __typename?: 'WorkerDeployment', id: string, url: string, deploymentIdentifier: any, deploymentDomain: string, createdAt: any } } } };

export type DeleteAliasMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  aliasName?: InputMaybe<Scalars['WorkerDeploymentIdentifier']['input']>;
}>;


export type DeleteAliasMutation = { __typename?: 'RootMutation', deployments: { __typename?: 'DeploymentsMutation', deleteAlias: { __typename?: 'DeleteAliasResult', id: string, aliasName?: any | null } } };

export type DeleteDeploymentMutationVariables = Exact<{
  appId: Scalars['ID']['input'];
  deploymentIdentifier: Scalars['ID']['input'];
}>;


export type DeleteDeploymentMutation = { __typename?: 'RootMutation', deployments: { __typename?: 'DeploymentsMutation', deleteWorkerDeploymentByIdentifier: { __typename?: 'DeleteWorkerDeploymentResult', id: string, deploymentIdentifier: any } } };

export type PaginatedWorkerDeploymentsQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
}>;


export type PaginatedWorkerDeploymentsQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, workerDeployments: { __typename?: 'WorkerDeploymentsConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null }, edges: Array<{ __typename?: 'WorkerDeploymentEdge', cursor: string, node: { __typename?: 'WorkerDeployment', id: string, url: string, deploymentIdentifier: any, deploymentDomain: string, createdAt: any } }> } } } };

export type SuggestedDevDomainNameQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type SuggestedDevDomainNameQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, suggestedDevDomainName: string } } };

export type DevDomainNameByAppIdQueryVariables = Exact<{
  appId: Scalars['String']['input'];
}>;


export type DevDomainNameByAppIdQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, devDomainName?: { __typename?: 'AppDevDomainName', id: string, name: any } | null } } };

export type PaginatedWorkerDeploymentAliasesQueryVariables = Exact<{
  appId: Scalars['String']['input'];
  first?: InputMaybe<Scalars['Int']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
}>;


export type PaginatedWorkerDeploymentAliasesQuery = { __typename?: 'RootQuery', app: { __typename?: 'AppQuery', byId: { __typename?: 'App', id: string, workerDeploymentAliases: { __typename?: 'WorkerDeploymentAliasesConnection', pageInfo: { __typename?: 'PageInfo', hasNextPage: boolean, hasPreviousPage: boolean, startCursor?: string | null, endCursor?: string | null }, edges: Array<{ __typename?: 'WorkerDeploymentAliasEdge', cursor: string, node: { __typename?: 'WorkerDeploymentAlias', id: string, aliasName?: any | null, url: string } }> } } } };
