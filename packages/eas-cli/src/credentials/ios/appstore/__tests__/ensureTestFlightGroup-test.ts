import { App, BetaGroup, BetaTester, User, UserRole } from '@expo/apple-utils';

import { ensureTestFlightGroupExistsAsync } from '../ensureTestFlightGroup';
import { isNonInteractiveByDefault } from '../../../../commandUtils/flags';
import Log from '../../../../log';
import { confirmAsync } from '../../../../prompts';

jest.mock('../../../../commandUtils/flags');
jest.mock('../../../../log');
jest.mock('../../../../ora');
jest.mock('../../../../prompts', () => ({
  confirmAsync: jest.fn(),
}));
jest.mock('@expo/apple-utils', () => ({
  ...jest.requireActual('@expo/apple-utils'),
  User: { getAsync: jest.fn() },
  BetaGroup: { deleteAsync: jest.fn() },
  BetaTester: { getAsync: jest.fn() },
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

function mockBulkResult(
  group: Partial<BetaGroup>,
  betaTesters: { email: string; assignmentResult: string; errors?: { key: string }[] }[]
): void {
  jest.mocked(group.createBulkBetaTesterAssignmentsAsync!).mockResolvedValue({
    attributes: { betaTesters },
  } as Awaited<ReturnType<BetaGroup['createBulkBetaTesterAssignmentsAsync']>>);
}

beforeEach(() => {
  jest.mocked(confirmAsync).mockReset();
  jest.mocked(User.getAsync).mockReset().mockResolvedValue([]);
  jest.mocked(BetaGroup.deleteAsync).mockReset();
  jest.mocked(BetaTester.getAsync).mockReset().mockResolvedValue([]);
  jest.mocked(isNonInteractiveByDefault).mockReset().mockReturnValue(false);
  jest.mocked(Log.log).mockReset();
  jest.mocked(Log.warn).mockReset();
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
    mockBulkResult(createdGroup, [{ email: 'admin@example.com', assignmentResult: 'ASSIGNED' }]);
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

  it('does not show emails in non-interactive mode', async () => {
    const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
    const app = mockApp({ groups: [], createdGroup });
    jest.mocked(User.getAsync).mockResolvedValue([mockUser({ email: 'admin@example.com' })]);

    mockBulkResult(createdGroup, [{ email: 'admin@example.com', assignmentResult: 'ASSIGNED' }]);
    await ensureTestFlightGroupExistsAsync(app, { nonInteractive: true });
    expect(Log.log).toHaveBeenCalledWith('TestFlight access enabled for 1 team admin');

    mockBulkResult(createdGroup, [
      {
        email: 'admin@example.com',
        assignmentResult: 'FAILED',
        errors: [{ key: 'Halliday.tester.invalid' }],
      },
    ]);
    await ensureTestFlightGroupExistsAsync(app, { nonInteractive: true });
    expect(Log.error).toHaveBeenCalledWith(
      'Error adding a user to TestFlight group "Team (Expo)": Halliday.tester.invalid'
    );
  });

  it('uses the username of an admin without an email', async () => {
    const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
    mockBulkResult(createdGroup, [{ email: 'apple-id@example.com', assignmentResult: 'ASSIGNED' }]);
    jest
      .mocked(User.getAsync)
      .mockResolvedValue([mockUser({ email: null, username: 'apple-id@example.com' })]);

    await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup }));

    expect(createdGroup.createBulkBetaTesterAssignmentsAsync).toHaveBeenCalledWith([
      { email: 'apple-id@example.com', firstName: 'Jane', lastName: 'Doe' },
    ]);
  });

  it('does not create a group when the admins cannot be loaded', async () => {
    jest.mocked(User.getAsync).mockRejectedValue(new Error('Forbidden'));
    const app = mockApp({ groups: [] });

    await expect(ensureTestFlightGroupExistsAsync(app)).rejects.toThrow('Forbidden');

    expect(app.createBetaGroupAsync).not.toHaveBeenCalled();
  });

  it('warns when there are no admins to add', async () => {
    const createdGroup = mockGroup({ hasAccessToAllBuilds: true });

    await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup }));

    expect(createdGroup.createBulkBetaTesterAssignmentsAsync).not.toHaveBeenCalled();
    expect(Log.warn).toHaveBeenCalledWith(
      expect.stringContaining('No team admins were found to add to TestFlight group "Team (Expo)"')
    );
  });

  describe('when the app already has groups', () => {
    const emptyGroup = mockGroup({ hasAccessToAllBuilds: true });
    const withAttributes = (attributes: Partial<BetaGroup['attributes']>): Partial<BetaGroup> => ({
      ...emptyGroup,
      attributes: { ...emptyGroup.attributes!, ...attributes },
    });

    it.each([
      ['an empty list of testers', emptyGroup],
      ['no list of testers', withAttributes({ betaTesters: undefined })],
    ])('warns when the only group is the automatic one and has %s', async (_description, group) => {
      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [group] }));

      expect(BetaTester.getAsync).toHaveBeenCalledWith(expect.anything(), {
        query: { filter: { betaGroups: ['group-id'] } },
      });
      expect(Log.warn).toHaveBeenCalledWith(
        'TestFlight group "Team (Expo)" has no testers. You can add them in App Store Connect. https://appstoreconnect.apple.com/apps/1234567890/testflight'
      );
    });

    it.each([
      ['has testers', [withAttributes({ betaTesters: [{} as BetaTester] })]],
      ['has another name', [withAttributes({ name: 'QA' })]],
      ['is not the only group', [emptyGroup, withAttributes({ name: 'QA' })]],
    ])('does not warn when the group %s', async (_description, groups) => {
      await ensureTestFlightGroupExistsAsync(mockApp({ groups }));

      expect(BetaTester.getAsync).not.toHaveBeenCalled();
      expect(Log.warn).not.toHaveBeenCalled();
    });

    it('does not warn when the request for the testers returns some', async () => {
      jest.mocked(BetaTester.getAsync).mockResolvedValue([{ attributes: {} } as BetaTester]);

      await ensureTestFlightGroupExistsAsync(
        mockApp({ groups: [withAttributes({ betaTesters: undefined })] })
      );

      expect(Log.warn).not.toHaveBeenCalled();
    });

    it('does not warn when the request for the testers fails', async () => {
      jest.mocked(BetaTester.getAsync).mockRejectedValue(new Error('Forbidden'));

      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [emptyGroup] }));

      expect(Log.warn).not.toHaveBeenCalled();
    });
  });

  describe('with an App Store Connect API key', () => {
    const context = { token: {} } as App['context'];
    const firstAdmin = { email: 'first@example.com', firstName: 'Jane', lastName: 'Doe' };
    const secondAdmin = { ...firstAdmin, email: 'second@example.com' };

    beforeEach(() => {
      jest
        .mocked(User.getAsync)
        .mockResolvedValue([
          mockUser({ username: firstAdmin.email }),
          mockUser({ username: secondAdmin.email }),
        ]);
    });

    it('adds admins one by one with their username as the email', async () => {
      const createdGroup = mockGroup({ hasAccessToAllBuilds: true });

      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup, context }));

      expect(jest.mocked(createdGroup.createBetaTesterAsync!).mock.calls).toEqual([
        [firstAdmin],
        [secondAdmin],
      ]);
      expect(createdGroup.createBulkBetaTesterAssignmentsAsync).not.toHaveBeenCalled();
      expect(BetaTester.getAsync).not.toHaveBeenCalled();
      expect(Log.log).toHaveBeenCalledWith(
        'TestFlight access enabled for: first@example.com, second@example.com'
      );
    });

    it('adds the other admins when one of them cannot be added', async () => {
      const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
      jest
        .mocked(createdGroup.createBetaTesterAsync!)
        .mockRejectedValueOnce(new Error('Tester(s) cannot be assigned'));

      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup, context }));

      expect(createdGroup.createBetaTesterAsync).toHaveBeenCalledTimes(2);
      expect(jest.mocked(Log.error).mock.calls).toEqual([
        [
          'Error adding user first@example.com to TestFlight group "Team (Expo)": Tester(s) cannot be assigned',
        ],
        [
          'Unable to add all admins to TestFlight group "Team (Expo)". You can add them manually in App Store Connect. https://appstoreconnect.apple.com/apps/1234567890/testflight',
        ],
      ]);
      expect(Log.log).not.toHaveBeenCalled();
    });

    it('does not report an error for an admin who is already in the group', async () => {
      const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
      jest
        .mocked(createdGroup.createBetaTesterAsync!)
        .mockRejectedValueOnce(new Error('Tester(s) cannot be assigned'));
      jest
        .mocked(BetaTester.getAsync)
        .mockResolvedValue([{ attributes: { email: 'First@example.com' } } as BetaTester]);

      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup, context }));

      expect(BetaTester.getAsync).toHaveBeenCalledWith(expect.anything(), {
        query: { filter: { betaGroups: ['group-id'] } },
      });
      expect(Log.error).not.toHaveBeenCalled();
      expect(Log.log).toHaveBeenCalledWith(
        'TestFlight access enabled for: second@example.com, first@example.com'
      );
    });

    it('reports the original error when the testers of the group cannot be loaded', async () => {
      const createdGroup = mockGroup({ hasAccessToAllBuilds: true });
      jest
        .mocked(createdGroup.createBetaTesterAsync!)
        .mockRejectedValueOnce(new Error('Tester(s) cannot be assigned'));
      jest.mocked(BetaTester.getAsync).mockRejectedValue(new Error('Forbidden'));

      await ensureTestFlightGroupExistsAsync(mockApp({ groups: [], createdGroup, context }));

      expect(Log.error).toHaveBeenCalledWith(
        'Error adding user first@example.com to TestFlight group "Team (Expo)": Tester(s) cannot be assigned'
      );
    });

    it.each([
      ['in non-interactive mode', { nonInteractive: true, isNonInteractiveByDefault: false }],
      ['in CI without the flag', { nonInteractive: false, isNonInteractiveByDefault: true }],
    ])('does not show emails %s', async (_description, options) => {
      jest.mocked(isNonInteractiveByDefault).mockReturnValue(options.isNonInteractiveByDefault);
      const { nonInteractive } = options;

      await ensureTestFlightGroupExistsAsync(
        mockApp({ groups: [], createdGroup: mockGroup({ hasAccessToAllBuilds: true }), context }),
        { nonInteractive }
      );
      expect(Log.log).toHaveBeenCalledWith('TestFlight access enabled for 2 team admins');

      const failingGroup = mockGroup({ hasAccessToAllBuilds: true });
      jest
        .mocked(failingGroup.createBetaTesterAsync!)
        .mockRejectedValue(new Error('The tester "First@example.com" cannot be assigned'));
      await ensureTestFlightGroupExistsAsync(
        mockApp({ groups: [], createdGroup: failingGroup, context }),
        { nonInteractive }
      );
      expect(Log.error).toHaveBeenCalledWith(
        'Error adding a user to TestFlight group "Team (Expo)": The tester <hidden> cannot be assigned'
      );

      const messages = [Log.log, Log.warn, Log.error].flatMap(fn => jest.mocked(fn).mock.calls);
      expect(JSON.stringify(messages)).not.toContain('@example.com');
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
