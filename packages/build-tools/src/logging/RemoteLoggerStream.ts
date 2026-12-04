import { bunyan } from '@expo/logger';
import assert from 'assert';
import { randomUUID } from 'crypto';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { Readable, Writable, pipeline } from 'stream';
import { promisify } from 'util';
import zlib from 'zlib';

import {
  type SignedUrl,
  SignedUrlUploadApiError,
  type UploadWithSignedUrlOptions,
  uploadWithSignedUrl,
} from '../storage/uploadWithSignedUrl';

type PromiseResolveFn = (value?: void | PromiseLike<void> | undefined) => void;

const pipe = promisify(pipeline);

class RemoteLoggerStream extends Writable {
  public writable = true;
  private readonly logger: bunyan;
  private readonly uploadMethod?: RemoteLoggerStream.UploadMethod;
  private readonly options: RemoteLoggerStream.Options;
  private readonly temporaryLogsPath: string;
  private readonly temporaryCompressedLogsPath: string;
  private readonly compress: string | null;
  private fileHandle?: number;
  private uploadingPromise?: Promise<void>;
  private hasChangesToUpload = false;
  private flushInterval?: NodeJS.Timeout;
  private buffer: string[] = [];
  private writePromise?: Promise<any>;
  private cleanUpCalled: boolean = false;

  constructor({ logger, uploadMethod, options }: RemoteLoggerStream.Config) {
    super();
    this.logger = logger;
    this.uploadMethod = uploadMethod;
    this.options = options;
    this.compress = options?.compress ?? this.findNormalizedHeader('contentencoding');
    this.temporaryLogsPath = path.join(os.tmpdir(), `logs-${randomUUID()}`);
    this.temporaryCompressedLogsPath = `${this.temporaryLogsPath}.compressed`;
  }

  private findNormalizedHeader(name: string): string | null {
    if (!this.uploadMethod) {
      return null;
    }

    const normalizedName = name.toLowerCase().replace('-', '');
    const fields = this.uploadMethod.signedUrl.headers;
    for (const key in fields) {
      if (key.toLowerCase().replace('-', '') === normalizedName) {
        return fields[key];
      }
    }

    return null;
  }

  public async init(initialUpload?: RemoteLoggerStream.InitialUploadOptions): Promise<void> {
    this.fileHandle = await fs.open(this.temporaryLogsPath, 'w+', 0o660);
    this.flushInterval = setInterval(() => this.flush(), this.options.uploadIntervalMs);
    await this.flush(true, initialUpload);
  }

  public async cleanUp(): Promise<void> {
    if (this.cleanUpCalled) {
      this.logger.info('Cleanup already called');
      return;
    }
    this.cleanUpCalled = true;
    if (!this.fileHandle) {
      throw new Error('You have to init the stream first!');
    }
    if (this.flushInterval) {
      clearInterval(this.flushInterval);
      this.flushInterval = undefined;
    }

    await this.safeWriteToFile(true);
    await fs.close(this.fileHandle);
    this.fileHandle = undefined;

    await this.flush(true);

    await fs.remove(this.temporaryLogsPath);
    await fs.remove(this.temporaryCompressedLogsPath);
    this.logger.info('Cleaning up log stream');
  }

  public write(rec: any): boolean {
    if (!this.fileHandle) {
      return true;
    }
    const logLine = `${JSON.stringify(rec)}\n`;
    this.buffer.push(logLine);
    void this.safeWriteToFile();
    return true;
  }

  private async safeWriteToFile(force = false): Promise<void> {
    if (this.writePromise && force) {
      await this.writePromise;
      await this.safeWriteToFile(force);
      return;
    }

    if (!this.fileHandle || Boolean(this.writePromise) || this.buffer.length === 0) {
      return;
    }

    const buffer = this.buffer.slice();
    try {
      this.writePromise = fs.write(this.fileHandle, buffer.join(''));
      await this.writePromise;
      this.buffer = this.buffer.slice(buffer.length);
      this.hasChangesToUpload = true;
    } catch (err) {
      this.logger.error({ err, origin: 'remote-logger' }, 'Failed to write logs to file');
    } finally {
      this.writePromise = undefined;
    }
  }

  private async flush(
    force = false,
    initialUpload?: RemoteLoggerStream.InitialUploadOptions
  ): Promise<void> {
    if (!force && !this.hasChangesToUpload) {
      return;
    }
    if (this.uploadingPromise) {
      await this.uploadingPromise;
      await this.flush(force, initialUpload);
      return;
    }
    await this.flushInternal(initialUpload);
  }

  private async flushInternal(
    initialUpload?: RemoteLoggerStream.InitialUploadOptions
  ): Promise<void> {
    await this.safeWriteToFile();

    let resolveFn!: PromiseResolveFn;
    this.hasChangesToUpload = false;
    this.uploadingPromise = new Promise(res => {
      resolveFn = res;
    });
    try {
      if (initialUpload) {
        await this.uploadInitialLogs(initialUpload);
      } else {
        await this.upload(this.uploadMethod?.signedUrl);
      }
    } catch (err) {
      this.logger.error({ err }, 'Failed to upload logs file');
    } finally {
      this.uploadingPromise = undefined;
      resolveFn();
    }
  }

  private async uploadInitialLogs({
    createOnlySignedUrl,
    timeoutMs,
    onFailure,
  }: RemoteLoggerStream.InitialUploadOptions): Promise<void> {
    const startedAt = performance.now();
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      await this.upload(createOnlySignedUrl, { signal, retries: 0 });
    } catch (error) {
      // The log object already exists, so it does not need a placeholder.
      if (error instanceof SignedUrlUploadApiError && error.status === 412) {
        return;
      }
      const failure = {
        error,
        timedOut: signal.aborted,
        elapsedMs: Math.round(performance.now() - startedAt),
      };
      // Keep diagnostic errors from rejecting initialization.
      void Promise.resolve()
        .then(() => onFailure(failure))
        .catch(() => {});
      throw error;
    }
  }

  private async upload(
    signedUrl: SignedUrl | undefined,
    uploadOptions?: UploadWithSignedUrlOptions
  ): Promise<void> {
    if (!signedUrl) {
      return;
    }

    const { size } = await fs.stat(this.temporaryLogsPath);
    const srcGeneratorAsync = async (): Promise<Readable> => {
      return await this.createCompressedStream(
        fs.createReadStream(this.temporaryLogsPath, { end: size })
      );
    };

    await uploadWithSignedUrl(
      {
        signedUrl,
        srcGeneratorAsync,
      },
      uploadOptions
    );
  }

  private async createCompressedStream(src: Readable): Promise<Readable> {
    if (!this.compress) {
      return src;
    }

    const dst = fs.createWriteStream(this.temporaryCompressedLogsPath);

    const encoder =
      this.compress === 'gzip'
        ? zlib.createGzip()
        : this.compress === 'br'
          ? zlib.createBrotliCompress({
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 0,
              },
            })
          : null;

    assert(encoder, `unknown encoder ${encoder}`);
    await pipe(src, encoder, dst);

    const { size } = await fs.stat(this.temporaryCompressedLogsPath);
    return fs.createReadStream(this.temporaryCompressedLogsPath, { end: size });
  }
}

namespace RemoteLoggerStream {
  export type InitialUploadOptions = {
    createOnlySignedUrl: SignedUrl;
    timeoutMs: number;
    onFailure: (result: InitialUploadFailure) => void;
  };

  export type InitialUploadFailure = { error: unknown; timedOut: boolean; elapsedMs: number };

  export enum CompressionMethod {
    GZIP = 'gzip',
    BR = 'br',
  }

  export interface Options {
    uploadIntervalMs: number;
    compress?: CompressionMethod;
  }

  export type UploadMethod = {
    signedUrl: SignedUrl;
  };

  export interface Config {
    logger: bunyan;
    uploadMethod?: UploadMethod;
    options: Options;
  }
}

export default RemoteLoggerStream;
