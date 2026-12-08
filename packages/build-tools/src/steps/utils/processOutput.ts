import { type bunyan } from '@expo/logger';
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';

const MAX_LINE_CHARS = 16 * 1024;
const MAX_OUTPUT_CHARS = 64 * 1024;

export function createProcessOutput(
  logger?: bunyan,
  secrets: string[] = [],
  formatLine: (line: string) => string | undefined = line => line
) {
  const redact = (text: string): string => {
    text = stripVTControlCharacters(text);
    for (const secret of secrets.filter(Boolean)) {
      for (const value of [
        secret,
        encodeURIComponent(secret),
        JSON.stringify(secret).slice(1, -1),
      ]) {
        text = text.replaceAll(value, '[REDACTED]');
      }
    }
    return text
      .replace(/([?&]token=)[^\s&#"'<>]+/gi, '$1[REDACTED]')
      .replace(/(argent:\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
      .replace(
        /("(?:[a-z_]*token|credential|password)"\s*:\s*")(?:\\.|[^"\\\r\n])*(")/gi,
        '$1[REDACTED]$2'
      )
      .replace(/(Bearer\s+)[^\s"'<>]+/gi, '$1[REDACTED]')
      .replace(
        /((?:--)?(?:token|credential|password)[=:]\s*|--(?:token|credential|password)\s+)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,&#"'<>()]+)/gi,
        '$1[REDACTED]'
      );
  };
  let output = '';
  const streams = (['stdout', 'stderr'] as const).map(source => {
    const decoder = new StringDecoder('utf8');
    let pending = '';
    let omitted = false;
    const publish = (): void => {
      const line = formatLine(omitted ? '[Overlong output line omitted.]' : pending);
      if (line !== undefined) {
        const redacted = redact(line);
        output = (output + redacted + '\n').slice(-MAX_OUTPUT_CHARS);
        logger?.info({ source }, redacted);
      }
      pending = '';
      omitted = false;
    };
    const appendText = (text: string): void => {
      const parts = text.split('\n');
      for (const [index, part] of parts.entries()) {
        if (!omitted) {
          if (pending.length + part.length > MAX_LINE_CHARS) {
            pending = '';
            omitted = true;
          } else {
            pending += part;
          }
        }
        if (index < parts.length - 1) {
          pending = pending.replace(/\r$/, '');
          publish();
        }
      }
    };
    return {
      append(chunk: Buffer | string): void {
        appendText(decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      },
      finish(): void {
        appendText(decoder.end());
        if (pending || omitted) {
          publish();
        }
      },
      getPending: () =>
        pending || omitted
          ? redact(formatLine(omitted ? '[Overlong output line omitted.]' : pending) ?? '')
          : '',
    };
  });
  return {
    stdout: streams[0],
    stderr: streams[1],
    finish: () => streams.forEach(stream => stream.finish()),
    getOutput: () =>
      (
        redact(output) +
        streams
          .map(stream => stream.getPending())
          .filter(Boolean)
          .join('\n')
      ).slice(-MAX_OUTPUT_CHARS),
  };
}
