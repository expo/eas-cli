import fs from 'fs-extra';
import got from 'got';
import { pipeline } from 'node:stream/promises';

type DownloadOptions = {
  retry?: number;
  timeout?: number;
  signal?: AbortSignal;
  expectedBytes?: number;
};

async function downloadFile(
  srcUrl: string,
  outputPath: string,
  { retry, timeout, signal, expectedBytes }: DownloadOptions
): Promise<void> {
  let attemptCount = 0;
  for (;;) {
    signal?.throwIfAborted();
    attemptCount += 1;
    try {
      const request = got.stream(srcUrl, { timeout });
      const file = fs.createWriteStream(outputPath);
      await pipeline(request, file, { signal });
      if (expectedBytes !== undefined && file.bytesWritten !== expectedBytes) {
        throw new Error(`Expected ${expectedBytes} bytes, received ${file.bytesWritten}.`);
      }
      return;
    } catch (err: any) {
      if (await fs.pathExists(outputPath)) {
        await fs.remove(outputPath);
      }
      signal?.throwIfAborted();
      if (attemptCount > (retry ?? 0)) {
        throw new Error(`Failed to download the file: ${err?.message}\n${err?.stack}`);
      }
    }
  }
}

export default downloadFile;
