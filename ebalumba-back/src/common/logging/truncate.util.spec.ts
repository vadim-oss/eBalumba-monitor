import { serializeForLog, truncateForLog, truncateText } from './truncate.util';

describe('truncateText', () => {
  it('returns the original text when within the limit', () => {
    expect(truncateText('short', 10)).toBe('short');
  });

  it('appends ellipsis when text exceeds the limit', () => {
    expect(truncateText('abcdefghij', 5)).toBe('abcde...');
  });
});

describe('truncateForLog', () => {
  it('keeps short text and reports that nothing was cut', () => {
    expect(truncateForLog('short', 10)).toEqual({
      value: 'short',
      truncated: false,
    });
  });

  it('serializes objects and flags the cut', () => {
    expect(truncateForLog({ text: 'x'.repeat(30) }, 12)).toEqual({
      value: `${'{"text":"xxx'}...`,
      truncated: true,
    });
  });

  it('spells out null, undefined and values JSON.stringify rejects', () => {
    expect(truncateForLog(null, 10).value).toBe('null');
    expect(truncateForLog(undefined, 10).value).toBe('undefined');
    expect(truncateForLog(10n, 10).value).toBe('10');
  });
});

describe('serializeForLog', () => {
  it('serializes objects as JSON and truncates the result', () => {
    const result = serializeForLog({ text: 'x'.repeat(300) }, 20);
    expect(result).toHaveLength(23);
    expect(result?.endsWith('...')).toBe(true);
  });

  it('returns null for empty values', () => {
    expect(serializeForLog(null, 10)).toBeNull();
    expect(serializeForLog(undefined, 10)).toBeNull();
  });
});
