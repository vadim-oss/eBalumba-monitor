import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { qualifiedTable } from '../database/sql/qualified-table';
import { RagWorkerStage } from './entities/rag-worker-deferral.entity';

/**
 * Write side of the worker deferrals. The retry time is computed from the
 * database clock, the same clock the backlog queries compare it with.
 */
@Injectable()
export class RagWorkerDeferralRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Holds `runId` out of the `stage` backlog for `delayMs` from now. */
  async defer(
    stage: RagWorkerStage,
    runId: string,
    delayMs: number,
  ): Promise<void> {
    await this.upsert(stage, runId, "now() + $3 * interval '1 millisecond'", [
      delayMs,
    ]);
  }

  /**
   * Holds `runId` out of the `stage` backlog for good (`next_attempt_at` is
   * `infinity`): the attempt failed for a reason a retry cannot change.
   */
  async park(stage: RagWorkerStage, runId: string): Promise<void> {
    await this.upsert(stage, runId, "'infinity'::timestamptz", []);
  }

  private async upsert(
    stage: RagWorkerStage,
    runId: string,
    nextAttemptAt: string,
    extra: unknown[],
  ): Promise<void> {
    const table = qualifiedTable(this.dataSource, 'rag_worker_deferrals');
    await this.dataSource.query(
      `INSERT INTO ${table} (message_understanding_run_id, stage, next_attempt_at, updated_at)
       VALUES ($1, $2, ${nextAttemptAt}, now())
       ON CONFLICT (message_understanding_run_id, stage)
       DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at, updated_at = now()`,
      [runId, stage, ...extra],
    );
  }
}
