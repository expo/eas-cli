import assert from 'assert';
import { stripVTControlCharacters } from 'util';

import Log from '../log';

let stdoutWrite: NodeJS.WriteStream['write'] | undefined;

export function isJsonOutputEnabled(): boolean {
  return stdoutWrite !== undefined;
}

export function enableJsonOutput(): void {
  if (stdoutWrite) {
    return;
  }
  stdoutWrite = process.stdout.write;
  process.stdout.write = process.stderr.write.bind(process.stderr);
}

export function printJsonOnlyOutput(
  value: object,
  { preserveNulls = false }: { preserveNulls?: boolean } = {}
): void {
  assert(stdoutWrite, 'this should only be called with --json flag');
  try {
    process.stdout.write = stdoutWrite;
    Log.log(JSON.stringify(sanitizeValue(value, preserveNulls), null, 2));
  } finally {
    process.stdout.write = process.stderr.write.bind(process.stderr);
  }
}

// process.exit() and oclif's top-level error handler can terminate before a piped write finishes.
export async function flushJsonOutputAsync(): Promise<void> {
  const write = stdoutWrite;
  if (write && process.stdout.writableLength > 0) {
    await new Promise<void>((resolve, reject) => {
      write.call(process.stdout, '', 'utf8', error => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
}

export interface ProjectRecoveryDetails {
  accountName?: string;
  accountsWithProjectCreationPermission: string[];
}

export interface JsonErrorOutput extends Partial<ProjectRecoveryDetails> {
  message: string;
  errorCode?: string;
  requestId?: string;
}

export function printJsonErrorOutput(error: JsonErrorOutput): void {
  // The command may have failed before it could enable JSON output.
  enableJsonOutput();
  printJsonOnlyOutput({ error: { ...error, message: stripVTControlCharacters(error.message) } });
}

function sanitizeValue(value: any, preserveNulls: boolean): unknown {
  if (Array.isArray(value)) {
    return value.map(val => sanitizeValue(val, preserveNulls));
  } else if (value && typeof value === 'object') {
    const result: Record<string, any> = {};
    Object.keys(value).forEach(key => {
      if (key !== '__typename' && (preserveNulls || value[key] !== null)) {
        result[key] = sanitizeValue(value[key], preserveNulls);
      }
    });
    return result;
  } else {
    return value;
  }
}
