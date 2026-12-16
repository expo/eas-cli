import { sanitizeTerminalMultilineText } from '../terminalText';

describe(sanitizeTerminalMultilineText, () => {
  it('keeps line breaks and tabs, and turns CRLF and CR into LF', () => {
    expect(sanitizeTerminalMultilineText('one\r\ntwo\rthree\n\tfour')).toBe(
      'one\ntwo\nthree\n\tfour'
    );
  });

  it('strips C0 and C1 control characters', () => {
    expect(sanitizeTerminalMultilineText('a\u001b[2Jb\u0007c\u009b2Jd\u007fe')).toBe('a[2Jbc2Jde');
  });

  it('trims surrounding whitespace', () => {
    expect(sanitizeTerminalMultilineText('\n  hello \n')).toBe('hello');
  });
});
