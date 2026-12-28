import {
  assertValidObserveAttributeFilters,
  parseObserveAttributeFilterAsync,
} from '../attributeFilters';

describe(parseObserveAttributeFilterAsync, () => {
  it('splits key and value on "="', async () => {
    await expect(
      parseObserveAttributeFilterAsync('analytics.session_id=abc', '--attribute')
    ).resolves.toEqual({
      key: 'analytics.session_id',
      value: 'abc',
    });
  });

  it('splits on the first "=" only, so the value may contain "="', async () => {
    await expect(parseObserveAttributeFilterAsync('token=a=b==', '--attribute')).resolves.toEqual({
      key: 'token',
      value: 'a=b==',
    });
  });

  it('keeps whitespace as is', async () => {
    await expect(parseObserveAttributeFilterAsync(' key = value ', '--attribute')).resolves.toEqual(
      {
        key: ' key ',
        value: ' value ',
      }
    );
  });

  it('rejects input without "="', async () => {
    await expect(
      parseObserveAttributeFilterAsync('analytics.session_id', '--attribute')
    ).rejects.toThrow(
      'Invalid --attribute filter "analytics.session_id". Expected key=value format.'
    );
  });

  it('rejects an empty key', async () => {
    await expect(parseObserveAttributeFilterAsync('=abc', '--attribute')).rejects.toThrow(
      'Invalid --attribute filter "=abc". Expected key=value format.'
    );
  });

  it('rejects an empty value', async () => {
    await expect(parseObserveAttributeFilterAsync('key=', '--attribute')).rejects.toThrow(
      'Invalid --attribute filter "key=". The value cannot be empty.'
    );
  });
});

describe(assertValidObserveAttributeFilters, () => {
  const filters = (...keys: string[]): { key: string; value: string }[] =>
    keys.map(key => ({ key, value: '1' }));

  it('accepts no filters', () => {
    expect(() => {
      assertValidObserveAttributeFilters(undefined, '--attribute');
    }).not.toThrow();
  });

  it('accepts up to 5 filters with unique keys', () => {
    expect(() => {
      assertValidObserveAttributeFilters(filters('a', 'b', 'c', 'd', 'e'), '--attribute');
    }).not.toThrow();
  });

  it('rejects more than 5 filters and names the flag', () => {
    expect(() => {
      assertValidObserveAttributeFilters(filters('a', 'b', 'c', 'd', 'e', 'f'), '--attribute');
    }).toThrow('--attribute can be used up to 5 times, but got 6.');
  });

  it('rejects a repeated key and names the flag', () => {
    expect(() => {
      assertValidObserveAttributeFilters(filters('a', 'b', 'a'), '--property');
    }).toThrow(
      '--property key "a" is used more than once. Each key can be filtered by only one value.'
    );
  });
});
