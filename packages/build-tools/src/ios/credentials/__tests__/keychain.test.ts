import spawn from '@expo/turtle-spawn';
import fs from 'fs-extra';
import { vol } from 'memfs';
import { v4 as uuid } from 'uuid';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { runFastlane } from '../../fastlane';
import Keychain, { cleanUpLeftoverKeychainsAsync, destroyCreatedKeychainsAsync } from '../keychain';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../fastlane');

const LOGIN_KEYCHAIN = '/Users/Jane Doe/Library/Keychains/login.keychain-db';
const SYSTEM_KEYCHAIN = '/Library/Keychains/System.keychain';
const RUNNING_PID = 1111;
const OTHER_USER_PID = 2222;
const STOPPED_PID = 3333;
const HOUR_MS = 60 * 60 * 1000;
const UUID = '3f0c1a52-7c1e-4f0b-9a35-5d2f6f1f8c11';

const logger = createMockLogger();
const spawnMock = jest.mocked(spawn);
const runFastlaneMock = jest.mocked(runFastlane);

let killSpy: jest.SpyInstance;
let runningPids: Set<number>;
// What `security` works on: the keychain search list, and the keychains that it cannot delete.
let searchList: string[];
let undeletableKeychains: Set<string>;

async function fakeSecurity(command: string, args: string[]): Promise<{ stdout: string }> {
  if (command === 'security' && args.length === 1 && args[0] === 'list-keychains') {
    return { stdout: searchList.map(keychain => `    "${keychain}"\n`).join('') };
  }
  if (command !== 'security' || args.length !== 2 || args[0] !== 'delete-keychain') {
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  }
  const keychainPath = args[1];
  if (undeletableKeychains.has(keychainPath)) {
    throw new Error('security exited with non-zero code: 1');
  }
  searchList = searchList.filter(keychain => keychain !== keychainPath);
  if (!(await fs.pathExists(keychainPath))) {
    throw new Error('security exited with non-zero code: 50');
  }
  await fs.remove(keychainPath);
  return { stdout: '' };
}

/** Adds a keychain to the search list, with a file that was last modified `ageMs` ago. */
async function addKeychainAsync(keychainPath: string, { ageMs = 0 } = {}): Promise<string> {
  const modifiedAt = new Date(Date.now() - ageMs);
  vol.fromJSON({ [keychainPath]: '' });
  await fs.utimes(keychainPath, modifiedAt, modifiedAt);
  searchList.push(keychainPath);
  return keychainPath;
}

async function createKeychainAsync(): Promise<Keychain> {
  const keychain = new Keychain();
  await keychain.create({ logger });
  await addKeychainAsync(keychain.data.path);
  return keychain;
}

function getDeletedKeychains(): string[] {
  return spawnMock.mock.calls
    .filter(([, args]) => args[0] === 'delete-keychain')
    .map(([, args]) => args[1]);
}

beforeEach(async () => {
  searchList = [];
  undeletableKeychains = new Set();
  runningPids = new Set([process.pid, RUNNING_PID]);
  spawnMock.mockImplementation(fakeSecurity as any);
  runFastlaneMock.mockReset();
  killSpy = jest.spyOn(process, 'kill').mockImplementation(pid => {
    if (runningPids.has(pid)) {
      return true;
    }
    throw Object.assign(new Error('kill failed'), {
      code: pid === OTHER_USER_PID ? 'EPERM' : 'ESRCH',
    });
  });
  await addKeychainAsync(LOGIN_KEYCHAIN);
});

afterEach(async () => {
  // The module remembers the keychains that it created. Do not carry them over to the next test.
  await destroyCreatedKeychainsAsync({ logger });
  killSpy.mockRestore();
});

describe(cleanUpLeftoverKeychainsAsync, () => {
  it('deletes every leftover keychain and keeps the other ones in their order', async () => {
    const first = await addKeychainAsync(`/tmp/eas-build-${STOPPED_PID}-${uuid()}.keychain`);
    const second = await addKeychainAsync(
      `/Volumes/Build Disk/tmp/eas-build-${STOPPED_PID}-${uuid()}.keychain`
    );
    await addKeychainAsync(SYSTEM_KEYCHAIN);
    const third = await addKeychainAsync(`/tmp/eas-build-${STOPPED_PID}-${uuid()}.keychain`);

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(spawnMock.mock.calls).toEqual([
      ['security', ['list-keychains'], { stdio: 'pipe' }],
      ['security', ['delete-keychain', first], { stdio: 'pipe' }],
      ['security', ['delete-keychain', second], { stdio: 'pipe' }],
      ['security', ['delete-keychain', third], { stdio: 'pipe' }],
    ]);
    expect(searchList).toEqual([LOGIN_KEYCHAIN, SYSTEM_KEYCHAIN]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['has no leftover keychain', [LOGIN_KEYCHAIN, SYSTEM_KEYCHAIN]],
    ['is empty', []],
  ])('deletes nothing when the search list %s', async (_description, keychains) => {
    searchList = [...keychains];

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(searchList).toEqual(keychains);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  // None of these files exist, so only the name protects the keychain.
  it.each([
    '/tmp/eas-build-certs.keychain',
    `/tmp/eas-build-${STOPPED_PID}.keychain`,
    `/tmp/my-eas-build-${STOPPED_PID}-${UUID}.keychain`,
    `/tmp/eas-build-${STOPPED_PID}-${UUID}-copy.keychain`,
    `/tmp/eas-build-${STOPPED_PID}-${UUID}.keychain/login.keychain-db`,
  ])('keeps a keychain that EAS did not create: %s', async keychainPath => {
    searchList = [LOGIN_KEYCHAIN, keychainPath];

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(getDeletedKeychains()).toEqual([]);
    expect(searchList).toEqual([LOGIN_KEYCHAIN, keychainPath]);
  });

  it.each([
    ['another build', RUNNING_PID],
    ['a build of another user', OTHER_USER_PID],
    ['this build', process.pid],
  ])('keeps the keychain of %s that still runs', async (_description, pid) => {
    const keychainPath = await addKeychainAsync(`/tmp/eas-build-${pid}-${uuid()}.keychain`, {
      ageMs: 48 * HOUR_MS,
    });

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(killSpy.mock.calls).toEqual([[pid, 0]]);
    expect(getDeletedKeychains()).toEqual([]);
    expect(searchList).toEqual([LOGIN_KEYCHAIN, keychainPath]);
  });

  it('recognizes the name that a build gives its keychain', async () => {
    const keychainPath = await addKeychainAsync(new Keychain().data.path);

    await cleanUpLeftoverKeychainsAsync({ logger });
    expect(searchList).toEqual([LOGIN_KEYCHAIN, keychainPath]);

    runningPids.delete(process.pid);
    await cleanUpLeftoverKeychainsAsync({ logger });
    expect(searchList).toEqual([LOGIN_KEYCHAIN]);
  });

  it('deletes a keychain without a pid in its name only when it is older than a day', async () => {
    const recent = await addKeychainAsync(`/tmp/eas-build-${uuid()}.keychain`, {
      ageMs: 23 * HOUR_MS,
    });
    const old = await addKeychainAsync(`/tmp/eas-build-${uuid()}.keychain`, {
      ageMs: 25 * HOUR_MS,
    });

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(getDeletedKeychains()).toEqual([old]);
    expect(searchList).toEqual([LOGIN_KEYCHAIN, recent]);
  });

  it('drops keychains whose file is gone, without a warning', async () => {
    searchList.push(
      `/tmp/eas-build-${uuid()}.keychain`,
      `/tmp/eas-build-${STOPPED_PID}-${uuid()}.keychain`
    );

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(searchList).toEqual([LOGIN_KEYCHAIN]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns about a keychain that it cannot delete and goes on with the next one', async () => {
    const stuck = await addKeychainAsync(`/tmp/eas-build-${STOPPED_PID}-${uuid()}.keychain`);
    await addKeychainAsync(`/tmp/eas-build-${STOPPED_PID}-${uuid()}.keychain`);
    undeletableKeychains.add(stuck);

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(searchList).toEqual([LOGIN_KEYCHAIN, stuck]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      expect.stringContaining(stuck)
    );
  });

  it('warns and deletes nothing when it cannot list the keychains', async () => {
    const err = Object.assign(new Error('spawn security ENOENT'), { code: 'ENOENT' });
    spawnMock.mockRejectedValueOnce(err);

    await cleanUpLeftoverKeychainsAsync({ logger });

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith({ err }, expect.any(String));
  });
});

describe(destroyCreatedKeychainsAsync, () => {
  it('deletes the keychains that this process created and no other', async () => {
    const leftover = await addKeychainAsync(`/tmp/eas-build-${STOPPED_PID}-${uuid()}.keychain`);
    const first = await createKeychainAsync();
    const second = await createKeychainAsync();

    await destroyCreatedKeychainsAsync({ logger });

    expect(spawnMock.mock.calls).toEqual([
      ['security', ['delete-keychain', first.data.path], { stdio: 'pipe' }],
      ['security', ['delete-keychain', second.data.path], { stdio: 'pipe' }],
    ]);
    expect(searchList).toEqual([LOGIN_KEYCHAIN, leftover]);
  });

  it('deletes a keychain that fastlane is still creating', async () => {
    let finishCreating: () => void = () => {};
    runFastlaneMock.mockReturnValueOnce(
      new Promise<any>(resolve => {
        finishCreating = () => {
          resolve(undefined);
        };
      })
    );
    const keychain = new Keychain();
    const createPromise = keychain.create({ logger });
    await addKeychainAsync(keychain.data.path);

    await destroyCreatedKeychainsAsync({ logger });
    finishCreating();
    await createPromise;

    expect(searchList).toEqual([LOGIN_KEYCHAIN]);
  });

  it('does nothing when the build has destroyed its keychain', async () => {
    const keychain = await createKeychainAsync();
    await keychain.destroy({ logger });

    await destroyCreatedKeychainsAsync({ logger });

    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('deletes a keychain that the build failed to destroy', async () => {
    const keychain = await createKeychainAsync();
    runFastlaneMock.mockRejectedValueOnce(new Error('fastlane was interrupted'));
    await expect(keychain.destroy({ logger })).rejects.toThrow('fastlane was interrupted');

    await destroyCreatedKeychainsAsync({ logger });

    expect(searchList).toEqual([LOGIN_KEYCHAIN]);
  });

  it('leaves nothing to destroy for the build that is being stopped', async () => {
    const keychain = await createKeychainAsync();
    await destroyCreatedKeychainsAsync({ logger });
    runFastlaneMock.mockClear();

    await keychain.destroy({ logger });

    expect(runFastlaneMock).not.toHaveBeenCalled();
    expect(getDeletedKeychains()).toEqual([keychain.data.path]);
  });

  it('warns about a keychain that it cannot delete and goes on with the next one', async () => {
    const stuck = await createKeychainAsync();
    await createKeychainAsync();
    undeletableKeychains.add(stuck.data.path);

    await destroyCreatedKeychainsAsync({ logger });

    expect(searchList).toEqual([LOGIN_KEYCHAIN, stuck.data.path]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      expect.stringContaining(stuck.data.path)
    );
  });
});
