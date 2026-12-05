import { Auth, InvalidUserCredentialsError, Session, Teams } from '@expo/apple-utils';

import { toggleConfirmAsync } from '../../../../prompts';
import { authenticateAsync } from '../authenticate';
import { UserAuthCtx } from '../authenticateTypes';
import { deletePasswordAsync, promptPasswordAsync } from '../resolveCredentials';

jest.mock('../../../../prompts');
jest.mock('../resolveCredentials', () => ({
  ...jest.requireActual('../resolveCredentials'),
  deletePasswordAsync: jest.fn(),
  promptPasswordAsync: jest.fn(),
}));
jest.mock('@expo/apple-utils', () => {
  const actual = jest.requireActual('@expo/apple-utils');
  return {
    ...actual,
    Auth: {
      ...actual.Auth,
      resetInMemoryData: jest.fn(),
      tryRestoringAuthStateFromUserCredentialsAsync: jest.fn(),
      loginWithAppSpecificPasswordAsync: jest.fn(),
      loginWithUserCredentialsAsync: jest.fn(),
    },
    Session: { ...actual.Session, getSessionAsYAML: jest.fn() },
    Teams: { ...actual.Teams, getTeamsAsync: jest.fn() },
  };
});

const authState = {
  username: 'user@example.com',
  context: { teamId: 'TEAM1' },
} as Session.AuthState;

beforeEach(() => {
  process.env = {
    EXPO_APPLE_ID: 'user@example.com',
    EXPO_APPLE_APP_SPECIFIC_PASSWORD: 'abcd-efgh-ijkl-mnop',
  };
  jest.resetAllMocks();
  jest.mocked(Auth.tryRestoringAuthStateFromUserCredentialsAsync).mockResolvedValue(null);
  jest.mocked(Auth.loginWithAppSpecificPasswordAsync).mockResolvedValue(authState);
  jest.mocked(Auth.loginWithUserCredentialsAsync).mockResolvedValue(authState);
  jest
    .mocked(Teams.getTeamsAsync)
    .mockResolvedValue([{ teamId: 'TEAM1', name: 'Team', type: 'Company/Organization' } as any]);
  jest.mocked(promptPasswordAsync).mockRejectedValue(new Error('prompted for a password'));
});

describe('authenticateAsync with an app-specific password', () => {
  it('signs in with the app-specific password from the environment', async () => {
    const authCtx = (await authenticateAsync({ teamId: 'TEAM1' })) as UserAuthCtx;

    expect(Auth.loginWithAppSpecificPasswordAsync).toHaveBeenCalledWith(
      {
        username: 'user@example.com',
        appSpecificPassword: 'abcd-efgh-ijkl-mnop',
        teamId: 'TEAM1',
        providerId: undefined,
      },
      { autoResolveProvider: true }
    );
    expect(Auth.loginWithUserCredentialsAsync).not.toHaveBeenCalled();
    expect(promptPasswordAsync).not.toHaveBeenCalled();
    expect(authCtx.appleId).toBe('user@example.com');
    expect(authCtx.team.id).toBe('TEAM1');
  });

  it('uses the Apple ID password when one is set', async () => {
    process.env.EXPO_APPLE_PASSWORD = 'apple-id-password';

    await authenticateAsync({ teamId: 'TEAM1' });

    expect(Auth.loginWithUserCredentialsAsync).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'user@example.com', password: 'apple-id-password' })
    );
    expect(Auth.loginWithAppSpecificPasswordAsync).not.toHaveBeenCalled();
  });

  it('uses a restored session before the app-specific password', async () => {
    jest.mocked(Auth.tryRestoringAuthStateFromUserCredentialsAsync).mockResolvedValue(authState);

    await authenticateAsync({ teamId: 'TEAM1' });

    expect(Auth.loginWithAppSpecificPasswordAsync).not.toHaveBeenCalled();
  });

  it('fails on a wrong app-specific password without a retry prompt', async () => {
    const error = new InvalidUserCredentialsError('Invalid app-specific password', {});
    jest.mocked(Auth.loginWithAppSpecificPasswordAsync).mockRejectedValue(error);
    // A declined retry prompt ends the process.
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    await expect(authenticateAsync({ teamId: 'TEAM1' })).rejects.toBe(error);

    expect(toggleConfirmAsync).not.toHaveBeenCalled();
    expect(deletePasswordAsync).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });
});
