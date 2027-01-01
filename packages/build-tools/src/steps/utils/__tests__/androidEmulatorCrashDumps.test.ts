import { mkdir, mkdtemp, rm, truncate, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { type CustomBuildContext } from '../../../customBuildContext';
import {
  getAndroidEmulatorCrashDatabaseRoot,
  uploadAndroidEmulatorCrashDumpsAsync,
} from '../androidEmulatorCrashDumps';
import { uploadDeviceRunSessionArtifactAsync } from '../deviceRunSessionArtifacts';

jest.mock('../deviceRunSessionArtifacts');
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

const ctx = {} as CustomBuildContext;
const upload = jest.mocked(uploadDeviceRunSessionArtifactAsync);
const since = new Date('2026-12-13T09:00:00Z');
let crashRoot: string;
let logger: ReturnType<typeof createMockLogger>;
let uploadedContents: Map<string, string>;

beforeEach(async () => {
  logger = createMockLogger();
  uploadedContents = new Map();
  crashRoot = await mkdtemp(path.join(os.tmpdir(), 'android-crash-dumps-'));
  upload.mockReset().mockImplementation(async (_ctx, { filename, openStream }) => {
    const chunks: Buffer[] = [];
    for await (const chunk of openStream()) {
      chunks.push(Buffer.from(chunk));
    }
    uploadedContents.set(filename, Buffer.concat(chunks).toString());
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await rm(crashRoot, { recursive: true, force: true });
});

async function writeDump(
  relativePath: string,
  modifiedAt: Date,
  contents = relativePath
): Promise<void> {
  const filePath = path.join(crashRoot, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, contents);
  await utimes(filePath, modifiedAt, modifiedAt);
}

function minutesAfterSince(minutes: number): Date {
  return new Date(since.getTime() + minutes * 60_000);
}

function uploadDumps(): Promise<void> {
  return uploadAndroidEmulatorCrashDumpsAsync(ctx, {
    deviceRunSessionId: 'session',
    androidTmp: crashRoot,
    since,
    logger,
  });
}

it('finds the crash databases where the emulator writes them', () => {
  const defaultRoot = path.join('/tmp', `android-${os.userInfo().username}`);
  expect(getAndroidEmulatorCrashDatabaseRoot(undefined)).toBe(defaultRoot);
  expect(getAndroidEmulatorCrashDatabaseRoot('')).toBe(defaultRoot);
  expect(getAndroidEmulatorCrashDatabaseRoot('/data/emulator-tmp')).toBe('/data/emulator-tmp');
});

it('uploads the newest three dumps written since the first launch, from every report state', async () => {
  await writeDump('emu-crash-37.2.13.db/pending/a.dmp', minutesAfterSince(1));
  await writeDump('emu-crash-37.2.13.db/completed/b.dmp', minutesAfterSince(4));
  await writeDump('emu-crash-37.2.13.db/new/c.dmp', minutesAfterSince(3));
  await writeDump('emu-crash-37.2.13.db/pending/d.dmp', minutesAfterSince(2));
  await writeDump('emu-crash-37.2.13.db/pending/stale.dmp', minutesAfterSince(-1));
  await writeDump('emu-crash-37.2.13.db/pending/notes.txt', minutesAfterSince(5));
  await writeDump('emu-crash-37.2.13.db/settings.dat', minutesAfterSince(5));
  await writeDump('other.db/pending/other.dmp', minutesAfterSince(5));

  await uploadDumps();

  expect([...uploadedContents.keys()]).toEqual(['b.dmp', 'c.dmp', 'd.dmp']);
  expect(uploadedContents.get('c.dmp')).toBe('emu-crash-37.2.13.db/new/c.dmp');
  expect(upload).toHaveBeenCalledWith(
    ctx,
    expect.objectContaining({
      deviceRunSessionId: 'session',
      artifactId: 'android-emulator-crash-b.dmp',
      name: 'Android Emulator crash dump (b.dmp)',
      filename: 'b.dmp',
      kind: 'simulator-crash',
      metadata: {
        __eas_type: 'simulator-crash',
        platform: 'android',
        source: 'emulator-crashpad',
        format: 'minidump',
        database: 'emu-crash-37.2.13.db',
        state: 'completed',
      },
      signal: expect.any(AbortSignal),
      attempts: 2,
    })
  );
  expect(logger.info).toHaveBeenCalledWith(
    expect.stringContaining('Uploaded Android Emulator crash dump b.dmp')
  );
});

it('uploads nothing when the emulator wrote no crash database', async () => {
  await expect(uploadDumps()).resolves.toBeUndefined();
  expect(upload).not.toHaveBeenCalled();
  expect(logger.warn).not.toHaveBeenCalled();
});

it('skips a dump over the size limit without using one of the three uploads, and continues after a failed upload', async () => {
  await writeDump('emu-crash-37.2.13.db/pending/large.dmp', minutesAfterSince(3));
  await truncate(path.join(crashRoot, 'emu-crash-37.2.13.db/pending/large.dmp'), 65 * 1024 * 1024);
  await utimes(
    path.join(crashRoot, 'emu-crash-37.2.13.db/pending/large.dmp'),
    minutesAfterSince(3),
    minutesAfterSince(3)
  );
  await writeDump('emu-crash-37.2.13.db/pending/failing.dmp', minutesAfterSince(2));
  await writeDump('emu-crash-37.2.13.db/pending/small.dmp', minutesAfterSince(1));
  await writeDump('emu-crash-37.2.13.db/pending/oldest.dmp', minutesAfterSince(0));
  upload.mockRejectedValueOnce(new Error('storage unavailable'));

  await uploadDumps();

  expect(upload.mock.calls.map(([, call]) => call.filename)).toEqual([
    'failing.dmp',
    'small.dmp',
    'oldest.dmp',
  ]);
  expect(uploadedContents.get('small.dmp')).toBe('emu-crash-37.2.13.db/pending/small.dmp');
  expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Skipping'));
  expect(logger.warn).toHaveBeenCalledWith(
    expect.anything(),
    expect.stringContaining('Could not upload Android Emulator crash dump failing.dmp')
  );
});
