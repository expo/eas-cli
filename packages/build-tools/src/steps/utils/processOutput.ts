import { type bunyan } from '@expo/logger';
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';

const MAX_LINE_CHARS = 16 * 1024;
const MAX_OUTPUT_CHARS = 64 * 1024;
const OVERLONG_LINE_LABEL = '[Overlong output line omitted.]';

export type ProcessOutputOptions = {
  transformLine?: (line: string) => string;
  /** Maximum raw input line length in characters (UTF-16 code units) before omission. */
  maxRawLineChars?: number;
  overlongRawLineLabel?: string | ((rawLinePrefix: string) => string | undefined);
};

export function createProcessOutput(
  logger?: bunyan,
  secrets: string[] = [],
  {
    transformLine,
    maxRawLineChars = MAX_LINE_CHARS,
    overlongRawLineLabel = OVERLONG_LINE_LABEL,
  }: ProcessOutputOptions = {}
) {
  const redactSecrets = (text: string): string => {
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
    return text;
  };
  const redactCredentialPatterns = (text: string): string =>
    text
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
  const redact = (text: string): string => redactCredentialPatterns(redactSecrets(text));
  const formatLines = (raw: string): string[] => {
    if (!transformLine) {
      return [redact(raw)];
    }
    return redactSecrets(transformLine(raw))
      .split('\n')
      .map(line => {
        const clean = line.replace(/\r$/, '');
        return clean.length > MAX_LINE_CHARS
          ? OVERLONG_LINE_LABEL
          : redactCredentialPatterns(clean);
      });
  };
  const resolveOverlongLabel = (rawLinePrefix: string): string =>
    (typeof overlongRawLineLabel === 'function'
      ? overlongRawLineLabel(rawLinePrefix)
      : overlongRawLineLabel) ?? OVERLONG_LINE_LABEL;
  let output = '';
  const streams = (['stdout', 'stderr'] as const).map(source => {
    const decoder = new StringDecoder('utf8');
    let pending = '';
    let omitted = false;
    let omittedLabel = OVERLONG_LINE_LABEL;
    const publish = (): void => {
      const lines = omitted ? [omittedLabel] : formatLines(pending);
      for (const line of lines) {
        output = (output + line + '\n').slice(-MAX_OUTPUT_CHARS);
        logger?.info({ source }, line);
      }
      pending = '';
      omitted = false;
      omittedLabel = OVERLONG_LINE_LABEL;
    };
    const appendText = (text: string): void => {
      const parts = text.split('\n');
      for (const [index, part] of parts.entries()) {
        if (!omitted) {
          if (pending.length + part.length > maxRawLineChars) {
            // The Appium-specific label is used only when a JSON-shaped prefix is visible
            // within the first 262,145 UTF-16 units (`maxRawLineChars + 1`); the line
            // content is omitted either way.
            const rawLinePrefix =
              pending + part.slice(0, Math.max(0, maxRawLineChars + 1 - pending.length));
            omittedLabel = resolveOverlongLabel(rawLinePrefix);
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
      getPending: () => {
        if (omitted) {
          return omittedLabel;
        }
        if (!pending) {
          return '';
        }
        return formatLines(pending).join('\n');
      },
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
