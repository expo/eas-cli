import assert from 'node:assert';

import { getMockViewerUserPermission } from '../../__tests__/viewerUserPermission';
import { AppFragment, Role } from '../../graphql/generated';
import { Actor } from '../../user/User';

export const jester: Actor = {
  __typename: 'User' as const,
  id: 'jester-id',
  email: 'jester@example.com',
  username: 'jester',
  accounts: [
    {
      id: 'jester-account-id',
      name: 'jester',
      viewerUserPermission2: getMockViewerUserPermission(Role.Admin),
    },
    {
      id: 'other-account-id',
      name: 'other',
      viewerUserPermission2: getMockViewerUserPermission(Role.ViewOnly),
    },
  ],
  isExpoAdmin: false,
  featureGates: {},
};

export const jester2 = {
  __typename: 'User',
  id: 'jester2-id',
  username: 'jester2',
  accounts: [
    {
      id: 'jester2-account-id',
      name: 'jester2',
      viewerUserPermission2: getMockViewerUserPermission(Role.Admin),
    },
  ],
  isExpoAdmin: false,
  featureGates: {},
};

export const robot: Actor = {
  __typename: 'Robot',
  id: 'robot-id',
  firstName: 'Test Robot',
  accounts: [
    {
      id: 'robot-account-id',
      name: 'robot-account',
      viewerUserPermission2: getMockViewerUserPermission(Role.Owner),
    },
  ],
  isExpoAdmin: false,
  featureGates: {},
};

assert(jester.__typename === 'User');
export const testUsername = jester.username;
export const testSlug = 'testApp';
export const testProjectId = '7ef93448-3bc7-4b57-be32-99326dcf24f0';
export const testBundleIdentifier = 'test.com.app';
export const testPackageName = 'test.com.app';
export const testExperienceName = `@${testUsername}/${testSlug}`;
export const testJester2ExperienceName = `@${jester2.username}/${testSlug}`;
export const testAppLookupParams = {
  accountName: testUsername,
  projectName: testSlug,
  bundleIdentifier: testBundleIdentifier,
};

export const testAppJson = {
  name: 'testing 123',
  version: '0.1.0',
  slug: testSlug,
  sdkVersion: '38.0.0',
  ios: { bundleIdentifier: testBundleIdentifier },
  android: { package: testPackageName },
  extra: {
    eas: {
      projectId: testProjectId,
    },
  },
};

/** The app config of a project that sets its Android package with the variable `APP_ID`. */
export function createAppJsonWithAppId({ APP_ID = testPackageName }: NodeJS.ProcessEnv): object {
  return { ...testAppJson, android: { package: APP_ID } };
}

export const testAppJsonWithDifferentOwner = {
  ...testAppJson,
  owner: jester2.username,
};

export const testAppQueryByIdResponse: AppFragment = {
  id: testProjectId,
  slug: testSlug,
  name: 'testing 123',
  fullName: testExperienceName,
  ownerAccount: jester.accounts[0],
};
