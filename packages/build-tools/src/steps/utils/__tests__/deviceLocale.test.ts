import { UserError } from '@expo/eas-build-job';

import { parseDeviceLocaleInput } from '../deviceLocale';

describe(parseDeviceLocaleInput, () => {
  it.each([undefined, null, '', '   '])('treats %p as no locale', value => {
    expect(parseDeviceLocaleInput(value)).toBeUndefined();
  });

  it.each([
    ['de-DE', 'de-DE'],
    [' de-de ', 'de-DE'],
    ['ja', 'ja'],
    ['zh-hans-cn', 'zh-Hans-CN'],
    ['es-419', 'es-419'],
    ['fil-PH', 'fil-PH'],
    ['iw', 'he'],
  ])('accepts %p as %p', (value, expected) => {
    expect(parseDeviceLocaleInput(value)).toBe(expected);
  });

  it.each([
    'de_DE',
    'en-US-u-ca-buddhist',
    'de-DE-1996',
    'hy-arevmda',
    'x-private',
    'und',
    'und-DE',
    'not a tag',
  ])('rejects %p', value => {
    expect(() => parseDeviceLocaleInput(value)).toThrow(UserError);
    expect(() => parseDeviceLocaleInput(value)).toThrow(
      `Invalid device locale "${value}". Use a BCP 47 language tag`
    );
  });
});
