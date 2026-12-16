import { type bunyan } from '@expo/logger';

import { createProcessOutput } from '../processOutput';

const logger = { info: jest.fn() } as unknown as bunyan;

beforeEach(() => jest.clearAllMocks());

it('redacts split credentials before publishing complete lines', () => {
  const output = createProcessOutput(logger, ['turn secret']);
  output.stdout.append('https://preview.test/?tok');
  output.stdout.append('en=preview-secret&ok=true\n');
  output.stderr.append('Authorization: Bea');
  output.stderr.append('rer tool-secret\n{"credential":"turn secret"}\n');
  expect(logger.info).toHaveBeenNthCalledWith(
    1,
    { source: 'stdout' },
    'https://preview.test/?token=[REDACTED]&ok=true'
  );
  expect(logger.info).toHaveBeenNthCalledWith(
    2,
    { source: 'stderr' },
    'Authorization: Bearer [REDACTED]'
  );
  expect(output.getOutput()).not.toMatch(/preview-secret|tool-secret|turn secret/);
});

it.each([
  [
    'argent link argent://startup-secret@127.0.0.1:5678',
    'argent link argent://[REDACTED]@127.0.0.1:5678',
  ],
  [
    'argent link argent://encoded%2Fsecret@127.0.0.1:5678',
    'argent link argent://[REDACTED]@127.0.0.1:5678',
  ],
  [
    'argent link --host 127.0.0.1 --port 5678 --token startup-secret',
    'argent link --host 127.0.0.1 --port 5678 --token [REDACTED]',
  ],
  ['(or: argent link --token startup-secret)', '(or: argent link --token [REDACTED])'],
  [
    'argent link --token "quoted \\"secret\\"" --port 5678',
    'argent link --token [REDACTED] --port 5678',
  ],
  ["argent link --token='quoted secret' --port 5678", 'argent link --token=[REDACTED] --port 5678'],
])('redacts startup credentials at every chunk boundary: %s', (line, expected) => {
  for (let split = 0; split <= line.length; split++) {
    jest.mocked(logger.info).mockClear();
    const output = createProcessOutput(logger);
    output.stdout.append(line.slice(0, split));
    expect(logger.info).not.toHaveBeenCalled();
    output.stdout.append(line.slice(split) + '\n');
    expect(logger.info).toHaveBeenCalledWith({ source: 'stdout' }, expected);
    expect(output.getOutput()).toBe(expected + '\n');
  }
});

it('keeps stdout and stderr fragments separate and decodes split UTF-8', () => {
  const output = createProcessOutput(logger);
  const bytes = Buffer.from('hello 🌍\n');
  output.stdout.append(bytes.subarray(0, 8));
  output.stderr.append('error\n');
  output.stdout.append(bytes.subarray(8));
  expect(logger.info).toHaveBeenNthCalledWith(1, { source: 'stderr' }, 'error');
  expect(logger.info).toHaveBeenNthCalledWith(2, { source: 'stdout' }, 'hello 🌍');
});

it('omits overlong lines completely and keeps logging the following diagnostics', () => {
  const output = createProcessOutput(logger);
  output.stdout.append('https://preview.test/?token=');
  output.stdout.append('secret'.repeat(20_000));
  expect(logger.info).not.toHaveBeenCalled();
  output.stdout.append('\nfatal diagnostic\n');
  expect(logger.info).toHaveBeenNthCalledWith(
    1,
    { source: 'stdout' },
    '[Overlong output line omitted.]'
  );
  expect(logger.info).toHaveBeenNthCalledWith(2, { source: 'stdout' }, 'fatal diagnostic');
  expect(output.getOutput()).not.toContain('secret');
});

it('splits multi-line and CRLF chunks and keeps a line exactly at the length limit', () => {
  const output = createProcessOutput(logger);
  const limit = 16 * 1024;
  output.stdout.append('first\r\nsecond\nthi');
  output.stdout.append('rd\n' + 'x'.repeat(limit - 1));
  output.stdout.append('x\n' + 'y'.repeat(limit) + 'y\nafter');
  output.finish();
  expect(jest.mocked(logger.info).mock.calls.map(([, line]) => line)).toEqual([
    'first',
    'second',
    'third',
    'x'.repeat(limit),
    '[Overlong output line omitted.]',
    'after',
  ]);
});

it('keeps unfinished stdout and stderr lines apart in diagnostics', () => {
  const output = createProcessOutput(logger);
  output.stdout.append('done\nDownloading 45%');
  output.stderr.append('fatal: port in use');
  expect(output.getOutput()).toBe('done\nDownloading 45%\nfatal: port in use');
  output.stdout.append('\n');
  expect(output.getOutput()).toBe('done\nDownloading 45%\nfatal: port in use');
});

it('redacts final partial lines and bounds diagnostics without capping live output', () => {
  const output = createProcessOutput(logger);
  for (let index = 0; index < 100; index++) {
    output.stdout.append('x'.repeat(1023) + '\n');
  }
  output.stderr.append('token=final-secret');
  output.finish();
  expect(logger.info).toHaveBeenCalledTimes(101);
  expect(logger.info).toHaveBeenLastCalledWith({ source: 'stderr' }, 'token=[REDACTED]');
  expect(output.getOutput()).toHaveLength(64 * 1024);
  expect(output.getOutput()).toContain('token=[REDACTED]');
});

it('applies newly learned secrets to pending output and retained diagnostics', () => {
  const secrets: string[] = [];
  const output = createProcessOutput(undefined, secrets);
  output.stdout.append('opaque-secret\n');
  output.stderr.append('opaque-secret');
  secrets.push('opaque-secret');
  expect(output.getOutput()).not.toContain('opaque-secret');
});

it('formats pending output only when a stream has buffered content', () => {
  const output = createProcessOutput(undefined, [], line => `[${line}]`);
  expect(output.getOutput()).toBe('');
  output.stdout.append('partial line');
  expect(output.getOutput()).toBe('[partial line]');
});

it('redacts JSON token fields with escaped quotes before the token is known', () => {
  const output = createProcessOutput(logger);
  output.stdout.append(JSON.stringify({ authToken: 'a"b', controlToken: 'android-secret' }) + '\n');
  expect(logger.info).toHaveBeenCalledWith(
    { source: 'stdout' },
    '{"authToken":"[REDACTED]","controlToken":"[REDACTED]"}'
  );
});

it('applies transformLine before secret redaction for logged and retained output', () => {
  const output = createProcessOutput(logger, ['/tmp/secret-dir'], {
    transformLine: line => {
      try {
        const parsed = JSON.parse(line);
        return typeof parsed.message === 'string' ? parsed.message : line;
      } catch {
        return line;
      }
    },
  });
  output.stderr.append(
    JSON.stringify({
      context: { requestId: 'REQ_SECRET_42' },
      level: 'error',
      message: 'failed at /tmp/secret-dir/file.log',
    }) + '\n'
  );
  output.stdout.append('plain /tmp/secret-dir/file.log');
  expect(logger.info).toHaveBeenCalledWith({ source: 'stderr' }, 'failed at [REDACTED]/file.log');
  expect(output.getOutput()).toBe('failed at [REDACTED]/file.log\nplain [REDACTED]/file.log');
  expect(output.getOutput()).not.toContain('REQ_SECRET_42');
});

it('supports separate raw-line bounds and splits multi-line transformed output with per-line limits', () => {
  const output = createProcessOutput(logger, ['/tmp/secret-dir'], {
    maxRawLineChars: 64 * 1024,
    overlongRawLineLabel: '[Raw record omitted]',
    transformLine: line => {
      const parsed = JSON.parse(line);
      return parsed.message;
    },
  });
  const first = 'a'.repeat(9_000);
  const second = 'b'.repeat(9_000);
  output.stderr.append(JSON.stringify({ message: `${first}\n${second} /tmp/secret-dir` }) + '\n');
  output.stderr.append(JSON.stringify({ message: 'x'.repeat(20_000) }) + '\n');
  output.stderr.append(JSON.stringify({ message: 'z'.repeat(70_000) }) + '\n');
  output.finish();

  expect(jest.mocked(logger.info).mock.calls).toEqual([
    [{ source: 'stderr' }, first],
    [{ source: 'stderr' }, `${second} [REDACTED]`],
    [{ source: 'stderr' }, '[Overlong output line omitted.]'],
    [{ source: 'stderr' }, '[Raw record omitted]'],
  ]);
  expect(output.getOutput()).not.toContain('/tmp/secret-dir');
});

it('redacts multi-line secrets in transformed messages before splitting lines and during pending reads', () => {
  const output = createProcessOutput(logger, ['first\nsecond'], {
    maxRawLineChars: 64 * 1024,
    transformLine: line => {
      const parsed = JSON.parse(line);
      return parsed.message;
    },
  });

  output.stderr.append(
    JSON.stringify({ message: `header\nfirst\nsecond\n${'x'.repeat(20_000)}\nfooter` }) + '\n'
  );
  expect(jest.mocked(logger.info).mock.calls).toEqual([
    [{ source: 'stderr' }, 'header'],
    [{ source: 'stderr' }, '[REDACTED]'],
    [{ source: 'stderr' }, '[Overlong output line omitted.]'],
    [{ source: 'stderr' }, 'footer'],
  ]);
  expect(output.getOutput()).toBe('header\n[REDACTED]\n[Overlong output line omitted.]\nfooter\n');

  output.stderr.append(JSON.stringify({ message: 'first\nsecond' }));
  expect(jest.mocked(logger.info)).toHaveBeenCalledTimes(4);
  expect(output.stderr.getPending()).toBe('[REDACTED]');
  expect(output.getOutput()).toBe(
    'header\n[REDACTED]\n[Overlong output line omitted.]\nfooter\n[REDACTED]'
  );
  expect(output.getOutput()).not.toMatch(/first|second/);

  output.finish();
  expect(jest.mocked(logger.info).mock.calls).toEqual([
    [{ source: 'stderr' }, 'header'],
    [{ source: 'stderr' }, '[REDACTED]'],
    [{ source: 'stderr' }, '[Overlong output line omitted.]'],
    [{ source: 'stderr' }, 'footer'],
    [{ source: 'stderr' }, '[REDACTED]'],
  ]);
  expect(output.stderr.getPending()).toBe('');
  expect(JSON.stringify(jest.mocked(logger.info).mock.calls)).not.toMatch(/first|second/);
  expect(output.getOutput()).not.toMatch(/first|second/);
});

it('applies built-in credential patterns per line after splitting transformed messages', () => {
  const output = createProcessOutput(logger, [], {
    maxRawLineChars: 64 * 1024,
    transformLine: line => {
      const parsed = JSON.parse(line);
      return parsed.message;
    },
  });

  output.stderr.append(JSON.stringify({ message: 'No password:\nDriver failed' }));
  expect(output.stderr.getPending()).toBe('No password:\nDriver failed');
  expect(output.getOutput()).toBe('No password:\nDriver failed');

  output.stderr.append('\n');
  output.stderr.append(
    JSON.stringify({ message: 'password: hidden-value\nBearer\nDriver failed' }) + '\n'
  );
  output.finish();

  expect(jest.mocked(logger.info).mock.calls).toEqual([
    [{ source: 'stderr' }, 'No password:'],
    [{ source: 'stderr' }, 'Driver failed'],
    [{ source: 'stderr' }, 'password: [REDACTED]'],
    [{ source: 'stderr' }, 'Bearer'],
    [{ source: 'stderr' }, 'Driver failed'],
  ]);
  expect(JSON.stringify(jest.mocked(logger.info).mock.calls)).not.toContain('hidden-value');
});

it('supports conditional overlongRawLineLabel callbacks with default fallback', () => {
  const output = createProcessOutput(logger, [], {
    maxRawLineChars: 16,
    overlongRawLineLabel: prefix =>
      prefix.trimStart().startsWith('{') ? '[JSON omitted]' : undefined,
  });

  output.stderr.append('p'.repeat(20));
  expect(output.stderr.getPending()).toBe('[Overlong output line omitted.]');
  expect(output.getOutput()).toBe('[Overlong output line omitted.]');
  output.stderr.append('\n');

  output.stderr.append('  {');
  output.stderr.append('x'.repeat(20));
  expect(output.stderr.getPending()).toBe('[JSON omitted]');
  expect(output.getOutput()).toBe('[Overlong output line omitted.]\n[JSON omitted]');
  output.finish();

  expect(jest.mocked(logger.info).mock.calls).toEqual([
    [{ source: 'stderr' }, '[Overlong output line omitted.]'],
    [{ source: 'stderr' }, '[JSON omitted]'],
  ]);
});
