import { parseArgs } from 'node:util';
import { CliUsageError } from './cli-command';

export interface CliOptionSpec {
  readonly type: 'string' | 'boolean';
}

export type CliOptionSpecs = Readonly<Record<string, CliOptionSpec>>;

export type CliOptionValues<O extends CliOptionSpecs> = {
  [K in keyof O]: O[K]['type'] extends 'boolean'
    ? boolean | undefined
    : string | undefined;
};

export interface CliArgsSpec<O extends CliOptionSpecs> {
  /** Long options (`--name value`, `--name=value`, `--flag`). */
  readonly options: O;
  /** Allowed number of positional arguments (default: none). */
  readonly positionals?: { readonly min: number; readonly max: number };
}

export interface ParsedCliArgs<O extends CliOptionSpecs> {
  readonly values: CliOptionValues<O>;
  readonly positionals: readonly string[];
}

/**
 * Strict argument parsing over `node:util.parseArgs`: unknown options,
 * a missing option value, a value that looks like another option and a wrong
 * positional count all become a `CliUsageError`.
 */
export function parseCliArgs<const O extends CliOptionSpecs>(
  args: readonly string[],
  spec: CliArgsSpec<O>,
): ParsedCliArgs<O> {
  const bounds = spec.positionals ?? { min: 0, max: 0 };
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...args],
      options: { ...spec.options },
      strict: true,
      allowPositionals: bounds.max > 0,
    });
  } catch (error) {
    throw new CliUsageError(
      error instanceof Error ? error.message : String(error),
    );
  }
  const { positionals } = parsed;
  if (positionals.length < bounds.min || positionals.length > bounds.max) {
    throw new CliUsageError(
      `Expected ${describeBounds(bounds)}, got ${positionals.length}.`,
    );
  }
  return {
    values: parsed.values as CliOptionValues<O>,
    positionals,
  };
}

/** Parses a decimal integer option within `min..max`; absent -> `fallback`. */
export function integerOption<F extends number | null>(
  name: string,
  raw: string | undefined,
  bounds: { readonly min: number; readonly max: number; readonly fallback: F },
): number | F {
  if (raw === undefined) {
    return bounds.fallback;
  }
  if (!/^\d+$/.test(raw)) {
    throw new CliUsageError(`--${name} must be an integer.`);
  }
  const value = Number(raw);
  if (value < bounds.min || value > bounds.max) {
    throw new CliUsageError(
      `--${name} must be within ${bounds.min}..${bounds.max}.`,
    );
  }
  return value;
}

function describeBounds(bounds: { min: number; max: number }): string {
  if (bounds.max === 0) {
    return 'no positional arguments';
  }
  const count =
    bounds.min === bounds.max
      ? `${bounds.min}`
      : `${bounds.min} to ${bounds.max}`;
  return `${count} positional argument${bounds.max === 1 ? '' : 's'}`;
}
