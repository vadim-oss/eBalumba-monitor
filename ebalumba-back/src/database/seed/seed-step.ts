/** Injection token for the ordered list of steps the {@link SeedRunner} runs. */
export const SEED_STEPS = Symbol('SEED_STEPS');

export interface SeedContext {
  /** Absolute seed directory every step reads its files from. */
  readonly seedDir: string;
  /** The configured `SEED_DIR` value as written, used in log output. */
  readonly displayDir: string;
}

/**
 * Outcome of one idempotent step. `inserted + updated + unchanged` is the
 * number of rows the step manages after the run; `deleted` counts rows the
 * step removed or disabled because the seed does not list them.
 */
export interface SeedStepResult {
  inserted: number;
  updated: number;
  unchanged: number;
  deleted: number;
}

/**
 * One unit of seeding (Command pattern). A step reads its part of the seed
 * directory, brings its tables in line with it and reports counts; it never
 * logs progress itself, the runner reports every step in one summary line.
 * Running a step twice with the same seed must report only `unchanged`.
 */
export interface SeedStep {
  /** Label used in the summary line, e.g. `regions`. */
  readonly name: string;
  run(context: SeedContext): Promise<SeedStepResult>;
}

export function seedStepResult(
  counts: Partial<SeedStepResult> = {},
): SeedStepResult {
  return {
    inserted: counts.inserted ?? 0,
    updated: counts.updated ?? 0,
    unchanged: counts.unchanged ?? 0,
    deleted: counts.deleted ?? 0,
  };
}

export function seedStepTotal(result: SeedStepResult): number {
  return result.inserted + result.updated + result.unchanged;
}

export function isSeedStepNoop(result: SeedStepResult): boolean {
  return seedStepTotal(result) === 0 && result.deleted === 0;
}
