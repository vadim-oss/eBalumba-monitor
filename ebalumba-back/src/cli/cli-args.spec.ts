import { integerOption, parseCliArgs } from './cli-args';
import { CliUsageError } from './cli-command';

const OPTIONS = {
  output: { type: 'string' },
  verbose: { type: 'boolean' },
} as const;

describe('parseCliArgs', () => {
  it('parses string and boolean options in both spellings', () => {
    expect(
      parseCliArgs(['--output', 'a.json', '--verbose'], { options: OPTIONS }),
    ).toEqual({
      values: { output: 'a.json', verbose: true },
      positionals: [],
    });
    expect(
      parseCliArgs(['--output=b.json'], { options: OPTIONS }).values.output,
    ).toBe('b.json');
  });

  it('leaves absent options undefined', () => {
    const { values } = parseCliArgs([], { options: OPTIONS });
    expect(values.output).toBeUndefined();
    expect(values.verbose).toBeUndefined();
  });

  it('accepts positionals within the declared bounds', () => {
    expect(
      parseCliArgs(['dir', '--verbose'], {
        options: OPTIONS,
        positionals: { min: 1, max: 1 },
      }).positionals,
    ).toEqual(['dir']);
  });

  it.each([
    [['--unknown'], /Unknown option '--unknown'/],
    [['--output'], /argument missing/],
    [['--output', '--verbose'], /ambiguous/],
    [['--verbose=yes'], /does not take an argument/],
    [['stray'], /positional/],
  ])('rejects %j as a usage error', (argv, message) => {
    expect(() => parseCliArgs(argv, { options: OPTIONS })).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs(argv, { options: OPTIONS })).toThrow(message);
  });

  it.each([
    [[], 'Expected 1 to 2 positional arguments, got 0.'],
    [['a', 'b', 'c'], 'Expected 1 to 2 positional arguments, got 3.'],
  ])('enforces the positional count for %j', (argv, message) => {
    expect(() =>
      parseCliArgs(argv, { options: {}, positionals: { min: 1, max: 2 } }),
    ).toThrow(message);
  });
});

describe('integerOption', () => {
  const bounds = { min: 1, max: 10, fallback: null };

  it('returns the fallback when absent and the value when valid', () => {
    expect(integerOption('limit', undefined, bounds)).toBeNull();
    expect(integerOption('limit', '7', bounds)).toBe(7);
    expect(integerOption('limit', '10', bounds)).toBe(10);
  });

  it.each([
    ['0', '--limit must be within 1..10.'],
    ['11', '--limit must be within 1..10.'],
    ['-1', '--limit must be an integer.'],
    ['1.5', '--limit must be an integer.'],
    ['many', '--limit must be an integer.'],
  ])('rejects %j', (raw, message) => {
    expect(() => integerOption('limit', raw, bounds)).toThrow(
      new CliUsageError(message),
    );
  });
});
