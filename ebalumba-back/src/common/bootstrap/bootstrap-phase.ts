/** Injection token for the ordered phases {@link ApplicationBootstrap} runs. */
export const BOOTSTRAP_PHASES = Symbol('BOOTSTRAP_PHASES');

/**
 * One startup stage (Command pattern). Phases run strictly in their declared
 * order, each awaited before the next, so a phase may rely on everything the
 * earlier ones prepared (seeded catalogues, built indexes, started providers).
 * A phase returns at most one human-readable summary line, which the
 * orchestrator logs; `null` means there is nothing worth reporting.
 */
export interface BootstrapPhase {
  /** Short label used in failure logs, e.g. `seed`. */
  readonly name: string;
  run(): Promise<string | null>;
}

/** Injection token for the background workers started by the last phase. */
export const BACKGROUND_WORKERS = Symbol('BACKGROUND_WORKERS');

/**
 * A periodic or one-shot background job owned by a feature module. It must
 * not start on its own (no `onApplicationBootstrap`): the bootstrap starts it
 * once seeding, indexes and ingestion are ready. Stopping stays with the
 * worker's own `onModuleDestroy`.
 */
export interface BackgroundWorker {
  /** Label used in the startup summary, e.g. `threat-expiration`. */
  readonly workerName: string;
  /** Starts the worker; resolves `false` when configuration disables it. */
  start(): Promise<boolean>;
}
