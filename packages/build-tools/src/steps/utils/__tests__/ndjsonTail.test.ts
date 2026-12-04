import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { type NdjsonTailCursor, createNdjsonTailCursor, readNdjsonTailAsync } from '../ndjsonTail';

// Real files: rotation depends on inodes and renames.
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

describe(readNdjsonTailAsync, () => {
  let directory: string;
  let file: string;
  let rotatedFile: string;
  let cursor: NdjsonTailCursor;

  beforeEach(async () => {
    directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ndjson-tail-'));
    file = path.join(directory, 'events.ndjson');
    rotatedFile = `${file}.1`;
    cursor = createNdjsonTailCursor();
  });

  afterEach(async () => {
    await fs.promises.rm(directory, { recursive: true, force: true });
  });

  async function readAsync(): Promise<string[]> {
    const result = await readNdjsonTailAsync({
      filePath: file,
      cursor,
      rotatedFilePath: rotatedFile,
    });
    cursor = result.cursor;
    return result.lines;
  }

  it('reads nothing while the file does not exist', async () => {
    await expect(readAsync()).resolves.toEqual([]);
    expect(cursor).toEqual({ offset: 0 });
  });

  it('returns only complete lines and keeps a split line for the next read', async () => {
    await fs.promises.writeFile(file, 'one\ntw');
    await expect(readAsync()).resolves.toEqual(['one']);
    expect(cursor.offset).toBe(4);

    await fs.promises.appendFile(file, 'o\nthree\n');
    await expect(readAsync()).resolves.toEqual(['two', 'three']);
    await expect(readAsync()).resolves.toEqual([]);
  });

  it('keeps a multi-byte character that is split across reads', async () => {
    const bytes = Buffer.from('🙂\n');
    await fs.promises.writeFile(file, bytes.subarray(0, 2));
    await expect(readAsync()).resolves.toEqual([]);
    await fs.promises.appendFile(file, bytes.subarray(2));
    await expect(readAsync()).resolves.toEqual(['🙂']);
  });

  it('hands over a cursor so that a second reader neither repeats nor loses a line', async () => {
    await fs.promises.writeFile(file, 'live-1\nsplit-');
    await expect(readAsync()).resolves.toEqual(['live-1']);
    const handedOver = { ...cursor };
    await fs.promises.appendFile(file, 'line\nafter\n');

    const drain = await readNdjsonTailAsync({ filePath: file, cursor: handedOver });

    expect(drain.lines).toEqual(['split-line', 'after']);
  });

  it('drains the rotated file, then reads the smaller new file from the start', async () => {
    await fs.promises.writeFile(file, 'line-1\nline-2\n');
    await expect(readAsync()).resolves.toEqual(['line-1', 'line-2']);
    await fs.promises.appendFile(file, 'line-3\nline-4\n');
    await fs.promises.rename(file, rotatedFile);
    await fs.promises.appendFile(file, 'line-5\n');

    const result = await readNdjsonTailAsync({
      filePath: file,
      cursor,
      rotatedFilePath: rotatedFile,
    });

    expect(result).toMatchObject({
      lines: ['line-3', 'line-4', 'line-5'],
      rotated: true,
      truncated: false,
    });
  });

  it('detects a rotation when the new file is larger than the old offset', async () => {
    await fs.promises.writeFile(file, 'a\n');
    await expect(readAsync()).resolves.toEqual(['a']);
    await fs.promises.appendFile(file, 'b\nc\n');
    await fs.promises.rename(file, rotatedFile);
    await fs.promises.writeFile(file, `${'d'.repeat(50)}\n${'e'.repeat(50)}\n`);

    await expect(readAsync()).resolves.toEqual(['b', 'c', 'd'.repeat(50), 'e'.repeat(50)]);
    await expect(readAsync()).resolves.toEqual([]);
  });

  it('drains the rotated file while the new file does not exist yet, and reads it once', async () => {
    await fs.promises.writeFile(file, 'line-1\n');
    await expect(readAsync()).resolves.toEqual(['line-1']);
    await fs.promises.appendFile(file, 'line-2\n');
    await fs.promises.rename(file, rotatedFile);

    await expect(readAsync()).resolves.toEqual(['line-2']);
    await expect(readAsync()).resolves.toEqual([]);
    await fs.promises.writeFile(file, 'line-3\n');
    await expect(readAsync()).resolves.toEqual(['line-3']);
  });

  it('reads a truncated file from the start and leaves the rotated file alone', async () => {
    await fs.promises.writeFile(rotatedFile, 'unrelated\n');
    await fs.promises.writeFile(file, 'line-1\nline-2\n');
    await expect(readAsync()).resolves.toEqual(['line-1', 'line-2']);
    const { ino } = await fs.promises.stat(file);
    await fs.promises.truncate(file, 0);
    await fs.promises.appendFile(file, 'line-3\n');
    expect((await fs.promises.stat(file)).ino).toBe(ino);

    const result = await readNdjsonTailAsync({
      filePath: file,
      cursor,
      rotatedFilePath: rotatedFile,
    });

    expect(result).toMatchObject({ lines: ['line-3'], rotated: false, truncated: true });
  });

  it('skips a rotated file that does not hold the old inode', async () => {
    await fs.promises.writeFile(file, 'line-1\n');
    await expect(readAsync()).resolves.toEqual(['line-1']);
    // The old file stays on disk elsewhere, so no new file can reuse its inode.
    await fs.promises.rename(file, path.join(directory, 'elsewhere.ndjson'));
    await fs.promises.writeFile(rotatedFile, 'unrelated\n');
    await fs.promises.writeFile(file, 'line-2\n');

    await expect(readAsync()).resolves.toEqual(['line-2']);
  });

  it('reads a replaced file from the start when there is no rotated file path', async () => {
    await fs.promises.writeFile(file, 'line-1\n');
    let result = await readNdjsonTailAsync({ filePath: file, cursor });
    await fs.promises.rename(file, rotatedFile);
    await fs.promises.writeFile(file, 'line-2\nline-3\n');

    result = await readNdjsonTailAsync({ filePath: file, cursor: result.cursor });

    expect(result).toMatchObject({ lines: ['line-2', 'line-3'], rotated: true });
  });
});
