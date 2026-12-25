import { App, BetaGroup, User, UserRole } from '@expo/apple-utils';

import { ensureTestFlightGroupExistsAsync } from '../ensureTestFlightGroup';
import Log from '../../../../log';
import { confirmAsync } from '../../../../prompts';

jest.mock('../../../../log');
jest.mock('../../../../ora');
jest.mock('../../../../prompts', () => ({
  confirmAsync: jest.fn(),
}));
jest.mock('@expo/apple-utils', () => ({
  ...jest.requireActual('@expo/apple-utils'),
  User: { getAsync: jest.fn() },
  BetaGroup: { deleteAsync: jest.fn() },
}));

function mockApp({
  groups,
  createdGroup,
  context = {},
}: {
  groups: Partial<BetaGroup>[];
  createdGroup?: Partial<BetaGroup>;
  context?: App['context'];
}): App {
  return {
    id: '1234567890',
    context,
    getBetaGroupsAsync: jest.fn().mockResolvedValue(groups),
    createBetaGroupAsync: jest.fn().mockResolvedValue(createdGroup),
  } as unknown as App;
}

function mockGroup({
  hasAccessToAllBuilds,
}: {
  hasAccessToAllBuilds: boolean;
}): Partial<BetaGroup> {
  return {
    id: 'group-id',
    context: {} as BetaGroup['context'],
    attributes: {
      name: 'Team (Expo)',
      isInternalGroup: true,
      hasAccessToAllBuilds,
      betaTesters: [],
    } as unknown as BetaGroup['attributes'],
    createBulkBetaTesterAssignmentsAsync: jest.fn(),
    createBetaTesterAsync: jest.fn(),
  };
}

function mockUser(attributes: Partial<User['attributes']>): User {
  return {
    attributes: { firstName: 'Jane', lastName: 'Doe', roles: [UserRole.ADMIN], ...attributes },
  } as User;
}

beforeEach(() => {
  jest.mocked(confirmAsync).mockReset();
  jest.mocked(User.getAsync).mockReset().mockResolvedValue([]);
  jest.mocked(BetaGroup.deleteAsync).mockReset();
  jest.mocked(Log.log).mockReset();
  jest.mocked(Log.error).mockReset();
});

describe(ensureTestFlightGroupExistsAsync, () => {
  it('skips setup when the app already has beta groups', async () => {
    const app = mockApp({ groups: [mockGroup({ hasAccessToAllBuilds: true })] });

    await ensureTestFlightGroupExistsAsync(app, { nonInteractive: true });

    expect(app.createBetaGroupAsync).not.toHaveBeenCalled();
    expect(User.getAsync).not.toHaveBeenCalled();
  });

  it('creates a group and adds admins without prompting in non-interactive mode', async () => {
    const app = mockApp({
      groups: [],
      createdGroup: mockGroup({ hasAccessToAllBuilds: true }),
    });

    await ensureTestFlightGroupExistsAsync(app, { nonInteractive: true });

    expect(app.createBetaGroupAsync).toHaveBeenCalledWith({
      name: 'Team (Expo)',
      isInternalGroup: true,
      hasAccessToAllBuilds: true,
    });
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('adds admins in bulk with user authentication', async () => {
    const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
    jest.mocked(createdGroup.createBulkBetaTesterAssignmentsAsync!).mockResolvedValue({
      attributes: {
        betaTesters: [{ email: 'admin@example.com', assignmentResult: 'ASSIGNED' }],
      },
    } as Awaited<ReturnType<BetaGroup['createBulkBetaTesterAssignmentsAsync']>>);
    jest
      .mocked(User.getAsync)
      .mockResolvedValue([
        mockUser({ email: 'admin@example.com', username: 'apple-id@example.com' }),
        mockUser({ email: 'developer@example.com', roles: [UserRole.DEVELOPER] }),
      ]);

    await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup }));

    expect(createdGroup.createBulkBetaTesterAssignmentsAsync).toHaveBeenCalledWith([
      { email: 'admin@example.com', firstName: 'Jane', lastName: 'Doe' },
    ]);
    expect(createdGroup.createBetaTesterAsync).not.toHaveBeenCalled();
    expect(Log.log).toHaveBeenCalledWith('TestFlight access enabled for: admin@example.com');
  });

  describe('with an App Store Connect API key', () => {
    const context = { token: {} } as App['context'];

    it('adds admins one by one with their username as the email', async () => {
      const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
      jest
        .mocked(User.getAsync)
        .mockResolvedValue([
          mockUser({ username: 'first@example.com' }),
          mockUser({ username: 'second@example.com' }),
        ]);

      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup, context }));

      expect(jest.mocked(createdGroup.createBetaTesterAsync!).mock.calls).toEqual([
        [{ email: 'first@example.com', firstName: 'Jane', lastName: 'Doe' }],
        [{ email: 'second@example.com', firstName: 'Jane', lastName: 'Doe' }],
      ]);
      expect(createdGroup.createBulkBetaTesterAssignmentsAsync).not.toHaveBeenCalled();
      expect(Log.log).toHaveBeenCalledWith(
        'TestFlight access enabled for: first@example.com, second@example.com'
      );
    });

    it('adds the other admins when one of them cannot be added', async () => {
      const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
      jest
        .mocked(createdGroup.createBetaTesterAsync!)
        .mockRejectedValueOnce(new Error('Tester(s) cannot be assigned'));
      jest
        .mocked(User.getAsync)
        .mockResolvedValue([
          mockUser({ username: 'first@example.com' }),
          mockUser({ username: 'second@example.com' }),
        ]);

      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup, context }));

      expect(createdGroup.createBetaTesterAsync).toHaveBeenCalledTimes(2);
      expect(Log.error).toHaveBeenCalledWith(
        'Error adding user first@example.com to TestFlight group "Team (Expo)": Tester(s) cannot be assigned'
      );
      expect(Log.error).toHaveBeenCalledWith(
        expect.stringContaining('Unable to add all admins to TestFlight group "Team (Expo)"')
      );
    });
  });

  it('does not prompt or delete the group in non-interactive mode when it lacks access to all builds', async () => {
    const app = mockApp({
      groups: [],
      createdGroup: mockGroup({ hasAccessToAllBuilds: false }),
    });

    await ensureTestFlightGroupExistsAsync(app, { nonInteractive: true });

    expect(confirmAsync).not.toHaveBeenCalled();
    expect(BetaGroup.deleteAsync).not.toHaveBeenCalled();
  });

  it('prompts to regenerate the group in interactive mode when it lacks access to all builds', async () => {
    jest.mocked(confirmAsync).mockResolvedValue(false);
    const app = mockApp({
      groups: [],
      createdGroup: mockGroup({ hasAccessToAllBuilds: false }),
    });

    await ensureTestFlightGroupExistsAsync(app, { nonInteractive: false });

    expect(confirmAsync).toHaveBeenCalled();
    expect(BetaGroup.deleteAsync).not.toHaveBeenCalled();
  });
});
