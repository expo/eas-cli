import { Platform } from '@expo/eas-build-job';
import { vol } from 'memfs';

import { Analytics } from '../../analytics/AnalyticsManager';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import {
  EnvironmentSecretType,
  EnvironmentVariableScope,
  EnvironmentVariableVisibility,
} from '../../graphql/generated';
import { EnvironmentVariablesQuery } from '../../graphql/queries/EnvironmentVariablesQuery';
import { Client } from '../../vcs/vcs';
import { createCredentialsContextAsync } from '../createContext';
import { jester, testAppJson, testProjectId } from './fixtures-constants';

jest.mock('fs');
jest.mock('../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../log');

describe(createCredentialsContextAsync, () => {
  const getDynamicPrivateProjectConfigAsync = jest.fn();
  const commandContext = {
    loggedIn: { actor: jester, graphqlClient: {} as ExpoGraphqlClient },
    getDynamicPrivateProjectConfigAsync,
    analytics: {} as Analytics,
    vcsClient: {} as Client,
  };

  it('evaluates the app config with the EAS environment variables and the env of the profile', async () => {
    vol.fromJSON({
      'eas.json': JSON.stringify({
        build: { preview: { environment: 'preview', env: { FROM_PROFILE: 'profile' } } },
      }),
    });
    getDynamicPrivateProjectConfigAsync.mockResolvedValue({
      exp: testAppJson,
      projectId: testProjectId,
    });
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([
      {
        id: 'test-variable-id',
        name: 'FROM_EAS',
        value: 'eas',
        environments: ['preview'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        scope: EnvironmentVariableScope.Project,
        visibility: EnvironmentVariableVisibility.Public,
        type: EnvironmentSecretType.String,
      },
    ]);
    const env = { FROM_EAS: 'eas', FROM_PROFILE: 'profile' };

    const { ctx } = await createCredentialsContextAsync(commandContext, Platform.ANDROID, {});

    expect(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).toHaveBeenCalledWith(
      {},
      { appId: testProjectId, environment: 'preview' }
    );
    expect(getDynamicPrivateProjectConfigAsync).toHaveBeenLastCalledWith({ env });
    expect(ctx.env).toEqual(env);
  });
});
