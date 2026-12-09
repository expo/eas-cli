import fs from 'node:fs';

const NEWLINE = 0x0a;

/**
 * Where an NDJSON tail stopped. It is a plain value, so one reader can hand it to another (for
 * example from a live poll to a final drain) and no line is read twice or lost.
 */
export type NdjsonTailCursor = {
  /** Inode of the file that `offset` belongs to. `undefined` until a file was opened. */
  ino?: number;
  /**
   * Byte offset just after the last complete line that was read. Bytes of a line that has no
   * newline yet stay after the offset, so the next read starts at that line again: a line that is
   * split across reads (or across a handover) is returned once, complete.
   */
  offset: number;
};

export type NdjsonTailRead = {
  /** Complete lines in file order, without the newline. */
  lines: string[];
  cursor: NdjsonTailCursor;
  /** The file was replaced (rename rotation, or delete and create) since the last read. */
  rotated: boolean;
  /** The same file became shorter than the offset (truncated in place), so it was read from 0. */
  truncated: boolean;
};

export function createNdjsonTailCursor(): NdjsonTailCursor {
  return { offset: 0 };
}

/**
 * Reads the complete lines that were appended to `filePath` since `cursor`.
 *
 * - The file is identified by its inode. When the inode changes (or the file is gone), the file
 *   was rotated or replaced. If `rotatedFilePath` holds the old inode (rename rotation, such as
 *   `events.ndjson` -> `events.ndjson.1`), its unread tail is read first; that file is final, so
 *   a last line without a newline is returned too. Then the new file is read from 0.
 * - While the file is missing (for example between the rename and the next write), the cursor is
 *   reset after the drain, so the next file is read from 0 and the rotated file is not read again.
 * - When the same inode is shorter than the offset, it was truncated in place and is read from 0.
 *
 * The file is opened before it is measured, so a rotation during a read cannot mix two files.
 */
export async function readNdjsonTailAsync({
  filePath,
  cursor,
  rotatedFilePath,
}: {
  filePath: string;
  cursor: NdjsonTailCursor;
  rotatedFilePath?: string;
}): Promise<NdjsonTailRead> {
  const lines: string[] = [];
  let next: NdjsonTailCursor = { ...cursor };
  let rotated = false;
  let truncated = false;

  const active = await openIfExistsAsync(filePath);
  try {
    if (next.ino !== undefined && (!active || active.ino !== next.ino)) {
      rotated = true;
      if (rotatedFilePath) {
        const previous = await openIfExistsAsync(rotatedFilePath);
        if (previous) {
          try {
            if (previous.ino === next.ino) {
              const start = previous.size >= next.offset ? next.offset : 0;
              const { lines: drained, rest } = await readLinesAsync(previous, start);
              lines.push(...drained);
              if (rest.length > 0) {
                lines.push(rest.toString('utf8'));
              }
            }
          } finally {
            await previous.handle.close();
          }
        }
      }
      next = createNdjsonTailCursor();
    }
    if (!active) {
      return { lines, cursor: next, rotated, truncated };
    }
    if (next.ino === undefined) {
      next.ino = active.ino;
    }
    if (active.size < next.offset) {
      truncated = true;
      next.offset = 0;
    }
    if (active.size > next.offset) {
      const { lines: appended, consumedBytes } = await readLinesAsync(active, next.offset);
      lines.push(...appended);
      next.offset += consumedBytes;
    }
    return { lines, cursor: next, rotated, truncated };
  } finally {
    await active?.handle.close();
  }
}

type OpenFile = { handle: fs.promises.FileHandle; ino: number; size: number };

async function openIfExistsAsync(filePath: string): Promise<OpenFile | undefined> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(filePath, 'r');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw err;
  }
  try {
    const stats = await handle.stat();
    return { handle, ino: stats.ino, size: stats.size };
  } catch (err) {
    await handle.close();
    throw err;
  }
}

async function readLinesAsync(
  file: OpenFile,
  start: number
): Promise<{ lines: string[]; consumedBytes: number; rest: Buffer }> {
  const length = file.size - start;
  const buffer = Buffer.alloc(length);
  let bytesReadTotal = 0;
  while (bytesReadTotal < length) {
    const { bytesRead } = await file.handle.read(
      buffer,
      bytesReadTotal,
      length - bytesReadTotal,
      start + bytesReadTotal
    );
    if (bytesRead === 0) {
      break;
    }
    bytesReadTotal += bytesRead;
  }
  const content = buffer.subarray(0, bytesReadTotal);
  const lastNewline = content.lastIndexOf(NEWLINE);
  if (lastNewline === -1) {
    return { lines: [], consumedBytes: 0, rest: content };
  }
  return {
    lines: content.subarray(0, lastNewline).toString('utf8').split('\n'),
    consumedBytes: lastNewline + 1,
    rest: content.subarray(lastNewline + 1),
  };
}
