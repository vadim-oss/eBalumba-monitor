import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { serializeError } from '../logging/error-serialize';
import { BOOTSTRAP_PHASES, BootstrapPhase } from './bootstrap-phase';

/**
 * The single owner of startup order. Feature services expose explicit
 * `start`/`run` methods instead of their own lifecycle hooks, and this
 * orchestrator calls them in one awaited sequence (see `bootstrap.module.ts`
 * for the order): database → seed → indexes → official alert provider →
 * ingestion → background workers. Nothing reads or ingests data before the
 * reference data it depends on exists, and `app.listen()` only happens after
 * every phase succeeded. A failing phase aborts startup.
 */
@Injectable()
export class ApplicationBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger(ApplicationBootstrap.name);

  constructor(
    @Inject(BOOTSTRAP_PHASES)
    private readonly phases: readonly BootstrapPhase[],
  ) {}

  onApplicationBootstrap(): Promise<void> {
    return this.run();
  }

  async run(): Promise<void> {
    for (const phase of this.phases) {
      const startedAt = Date.now();
      let summary: string | null;
      try {
        summary = await phase.run();
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: 'startup_phase_failed',
            phase: phase.name,
            error: serializeError(error),
          }),
        );
        throw error;
      }
      this.logger.debug(
        JSON.stringify({
          event: 'startup_phase_completed',
          phase: phase.name,
          durationMs: Date.now() - startedAt,
        }),
      );
      if (summary) {
        this.logger.log(summary);
      }
    }
  }
}
