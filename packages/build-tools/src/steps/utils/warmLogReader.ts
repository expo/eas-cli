import { type bunyan } from '@expo/logger';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { z } from 'zod';

import { createProcessOutput } from './processOutput';

const readAsync = promisify(fs.read);
const closeAsync = promisify(fs.close);

const StartupDiagnosticSchema = z.object({
  phase: z.enum([
    'app-install',
    'app-launch',
    'app.install',
    'app.launch',
    'app.launch.capabilities',
    'app.launch.terminate',
    'capture-module',
    'default-capabilities',
    'device-options',
    'device-resolution',
    'http-listener',
    'loader-and-defaults',
    'loader-arming',
    'native-capture',
    'preview-middleware',
    'preview-module',
    'screen-configuration',
    'simulator-boot',
    'simulator-bootstatus',
    'stale-loader-cleanup',
    'state-publication',
  ]),
  status: z.enum(['started', 'complete', 'failed']),
  durationMs: z.number().int().nonnegative().optional(),
});
const ReadinessDiagnosticSchema = z.object({
  status: z.enum(['ready', 'unavailable']),
  reason: z.enum(['session-unavailable', 'capture-start-failed']).optional(),
});

function formatSharedVmLogLine(line: string): string | undefined {
  // This log also contains controller output and errors that can include launch arguments.
  const match = /^\[(startup|readyz)\] (.+)$/.exec(line);
  if (!match) {
    return undefined;
  }
  const [, marker, payload] = match;
  try {
    const schema = marker === 'startup' ? StartupDiagnosticSchema : ReadinessDiagnosticSchema;
    const result = schema.safeParse(JSON.parse(payload));
    return result.success ? `[${marker}] ${JSON.stringify(result.data)}` : undefined;
  } catch {
    return undefined;
  }
}

export function followWarmLog({
  file,
  logger,
  secrets,
  sharedVmLog = false,
}: {
  file: string;
  logger: bunyan;
  secrets: string[];
  sharedVmLog?: boolean;
}) {
  const output = createProcessOutput(
    logger,
    secrets,
    sharedVmLog ? formatSharedVmLogLine : undefined
  );
  const buffer = Buffer.allocUnsafe(64 * 1024);
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  );
  let offset: number;
  let skipPartialLine = false;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error('The warm log is not a regular file.');
    }
    // Set the offset before the caller can adopt the service. Keep reading the same inode.
    offset = stat.size;
    if (offset > 0) {
      const bytesRead = fs.readSync(fd, buffer, 0, 1, offset - 1);
      // A line that started before attachment can be missing its credential prefix.
      skipPartialLine = bytesRead === 1 && buffer[0] !== 10;
    }
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }

  let timer: NodeJS.Timeout | undefined;
  let reading: Promise<void>;
  let stopping: Promise<void> | undefined;
  let readFailed = false;

  async function drainAsync(): Promise<void> {
    // Take a snapshot so draining still finishes if a service keeps writing during cleanup.
    const { size } = fs.fstatSync(fd);
    if (size < offset) {
      throw new Error('The warm log was truncated while forwarding.');
    }
    while (offset < size) {
      const { bytesRead } = await readAsync(
        fd,
        buffer,
        0,
        Math.min(buffer.length, size - offset),
        offset
      );
      if (bytesRead === 0) {
        return;
      }
      offset += bytesRead;
      const chunk = buffer.subarray(0, bytesRead);
      if (skipPartialLine) {
        const newline = chunk.indexOf(10);
        if (newline === -1) {
          continue;
        }
        skipPartialLine = false;
        output.stdout.append(chunk.subarray(newline + 1));
      } else {
        output.stdout.append(chunk);
      }
    }
  }

  function poll(): void {
    reading = drainAsync().then(
      () => {
        if (!stopping) {
          timer = setTimeout(poll, 250).unref();
        }
      },
      err => {
        readFailed = true;
        logger.warn({ err }, 'Could not read the warm service log.');
      }
    );
  }

  poll();
  return {
    getOutput: output.getOutput,
    stopAsync(): Promise<void> {
      clearTimeout(timer);
      return (stopping ??= (async () => {
        try {
          await reading;
          if (!readFailed) {
            await drainAsync();
          }
        } finally {
          try {
            output.finish();
          } finally {
            await closeAsync(fd);
          }
        }
      })());
    },
  };
}
