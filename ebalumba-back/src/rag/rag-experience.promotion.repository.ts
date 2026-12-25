import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  MessageClass,
  MessageDecision,
  RagQualityStatus,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RagExperience } from './entities/rag-experience.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';
import { currentRagCompatibility } from './rag.constants';
import { applyDatasetQualityUpdate } from './rag-experience.dataset-quality-update';
import {
  collectIntegrityReport,
  integrityInputOfExperience,
  RAG_INTEGRITY_MAX_REPORTED_ROWS,
  RagIntegrityViolationError,
  RagRetractedPromotionError,
  RETRACTED_NOT_REPROMOTED,
  type RagIntegrityOperation,
  type RagIntegrityReport,
} from './verified-promotion-policy';

export interface DatasetQualityUpdate {
  id: string;
  qualityStatus: RagQualityStatus;
  datasetSplit: string | null;
  /** Explicit message-level label; undefined leaves the stored one as is. */
  messageDecision?: MessageDecision | null;
  messageClass?: MessageClass | null;
  decisionConfidence?: number | null;
}

export interface DatasetQualitySyncResult {
  promoted: number;
  demoted: number;
  revision: number;
  integrityWarnings: RagIntegrityReport['warningCounts'];
  /** Retracted rows the dataset still marks VERIFIED; never re-promoted. */
  skippedRetracted: {
    count: number;
    reason: typeof RETRACTED_NOT_REPROMOTED;
    ids: string[];
  };
}

/**
 * Every quality change of a stored experience: retraction and the dataset
 * quality sync (the corpus bootstrap's promotion path). Each runs in one
 * transaction that locks the experience rows first, in ascending id order,
 * and bumps the corpus revision last, so two corpus mutations never wait on
 * each other in opposite orders (see corpus-lock-order.spec.ts). A row becomes VERIFIED only
 * through `assignVerifiedLocked`, which applies the verified promotion policy
 * (see verified-promotion-boundary.spec.ts).
 */
@Injectable()
export class RagExperiencePromotionRepository {
  private readonly logger = new Logger(RagExperiencePromotionRepository.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly appConfig: AppConfig,
    private readonly corpus: RagCorpusRevisionService,
  ) {}

  async retract(id: string): Promise<RagExperience> {
    return this.dataSource.transaction(async (manager) => {
      const row = await manager.findOne(RagExperience, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) {
        throw new NotFoundException(`RagExperience ${id} not found`);
      }
      const alreadyRejected =
        row.qualityStatus === RagQualityStatus.REJECTED && row.retractedAt;
      row.retractedAt = row.retractedAt ?? new Date();
      row.qualityStatus = RagQualityStatus.REJECTED;
      const saved = await manager.save(row);
      if (!alreadyRejected) {
        await this.corpus.bump('retracted', manager);
      }
      return saved;
    });
  }

  /**
   * Applies dataset qualities in one transaction. Every row that would become
   * VERIFIED is validated before anything is written; one integrity failure
   * rolls the whole sync back. A retracted row is never re-promoted: a fixed
   * example comes back as a new dataset revision instead.
   */
  async syncImportedDatasetQualities(
    updates: DatasetQualityUpdate[],
  ): Promise<DatasetQualitySyncResult> {
    return this.dataSource.transaction(async (manager) => {
      let promoted = 0;
      let demoted = 0;
      const skippedRetractedIds: string[] = [];
      const planned: Array<{
        row: RagExperience;
        update: DatasetQualityUpdate;
        changed: boolean;
      }> = [];
      const toPromote: RagExperience[] = [];
      const locked = await lockExperiences(
        manager,
        updates.map((update) => update.id),
      );
      for (const update of updates) {
        const row = locked.get(update.id);
        if (!row) {
          continue;
        }
        const outcome = applyDatasetQualityUpdate(row, update);
        if (outcome === 'skipped-retracted') {
          skippedRetractedIds.push(row.id);
          continue;
        }
        if (outcome.promotes) {
          promoted += 1;
          toPromote.push(row);
        }
        if (outcome.demotes) {
          demoted += 1;
        }
        if (outcome.nonVerifiedChange) {
          assignNonVerifiedQuality(row, update.qualityStatus);
        }
        planned.push({ row, update, changed: outcome.changed });
      }
      // Validated with the message-level label the row is promoted with; a
      // failure throws before the first write, so the transaction is rolled
      // back without touching any row, run or the corpus revision.
      const integrityWarnings = this.assignVerifiedLocked(
        toPromote,
        'dataset-import-sync',
      );
      let changedRows = 0;
      // Runs are locked in experience id order too.
      planned.sort((left, right) => compareIds(left.row.id, right.row.id));
      for (const item of planned) {
        await this.syncRunMessageLevel(
          manager,
          item.row.messageUnderstandingRunId,
          item.update,
        );
        if (!item.changed) {
          continue;
        }
        await manager.save(item.row);
        changedRows += 1;
      }
      let revision = await this.corpus.currentRevision(manager);
      if (changedRows > 0) {
        revision = await this.corpus.bump('dataset-import-sync', manager);
      }
      return {
        promoted,
        demoted,
        revision,
        integrityWarnings,
        skippedRetracted: {
          count: skippedRetractedIds.length,
          reason: RETRACTED_NOT_REPROMOTED,
          ids: skippedRetractedIds.slice(0, RAG_INTEGRITY_MAX_REPORTED_ROWS),
        },
      };
    });
  }

  /** The run keeps entity defaults when the dataset row has no explicit label. */
  private async syncRunMessageLevel(
    manager: EntityManager,
    runId: string,
    update: DatasetQualityUpdate,
  ): Promise<void> {
    if (!update.messageDecision || !update.messageClass) {
      return;
    }
    const run = await manager.findOne(MessageUnderstandingRun, {
      where: { id: runId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!run) {
      return;
    }
    const confidence =
      typeof update.decisionConfidence === 'number'
        ? update.decisionConfidence
        : run.decisionConfidence;
    if (
      run.messageDecision === update.messageDecision &&
      run.messageClass === update.messageClass &&
      run.decisionConfidence === confidence
    ) {
      return;
    }
    run.messageDecision = update.messageDecision;
    run.messageClass = update.messageClass;
    run.decisionConfidence = confidence;
    await manager.save(run);
  }

  /**
   * The only place a row becomes VERIFIED (guarded by
   * verified-promotion-boundary.spec.ts). The rows must already be locked in
   * the caller's transaction; all of them are checked before any is marked,
   * and a retracted row or a fatal integrity reason throws so the caller
   * writes nothing.
   */
  private assignVerifiedLocked(
    rows: RagExperience[],
    operation: RagIntegrityOperation,
  ): RagIntegrityReport['warningCounts'] {
    if (rows.length === 0) {
      return {};
    }
    // Lifecycle before content: a retracted row is refused whatever it holds.
    const retracted = rows.filter((row) => row.retractedAt != null);
    if (retracted.length > 0) {
      const error = new RagRetractedPromotionError(
        operation,
        retracted.map((row) => row.id),
      );
      this.logger.warn(
        JSON.stringify({
          event: 'rag_experience_promotion_rejected',
          operation,
          reason: RETRACTED_NOT_REPROMOTED,
          totalRejected: error.totalRetracted,
          experienceIds: error.experienceIds,
        }),
      );
      throw error;
    }
    const report = collectIntegrityReport(
      rows.map((row) => ({
        id: row.id,
        input: integrityInputOfExperience(row),
      })),
      {
        mode: 'COMPATIBILITY_REQUIRED',
        expectedVersions: currentRagCompatibility({
          embeddingModel: this.appConfig.ai.embeddingModel(),
          embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
        }),
      },
    );
    if (report.rejected.length > 0) {
      const error = new RagIntegrityViolationError(operation, report);
      this.logger.warn(
        JSON.stringify({
          event: 'rag_experience_promotion_rejected',
          operation,
          checked: report.checked,
          totalRejected: error.totalRejected,
          fatalCounts: report.fatalCounts,
          experienceIds: error.rejected.map((item) => item.id),
        }),
      );
      throw error;
    }
    // Debug: the dataset sync returns the counts to its caller (the corpus
    // bootstrap report).
    if (Object.keys(report.warningCounts).length > 0) {
      this.logger.debug(
        JSON.stringify({
          event: 'rag_experience_promotion_warnings',
          operation,
          checked: report.checked,
          warningCounts: report.warningCounts,
        }),
      );
    }
    for (const row of rows) {
      row.qualityStatus = RagQualityStatus.VERIFIED;
    }
    return report.warningCounts;
  }
}

/**
 * Locks the given experiences with one `SELECT ... ORDER BY id FOR UPDATE`,
 * so every corpus mutation takes its row locks in ascending id order. Missing
 * ids are absent from the result; the map iterates in id order.
 */
async function lockExperiences(
  manager: EntityManager,
  ids: readonly string[],
): Promise<Map<string, RagExperience>> {
  const sorted = [...new Set(ids)].sort(compareIds);
  if (sorted.length === 0) {
    return new Map();
  }
  const rows = await manager.find(RagExperience, {
    where: { id: In(sorted) },
    order: { id: 'ASC' },
    lock: { mode: 'pessimistic_write' },
  });
  return new Map(rows.map((row) => [row.id, row]));
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Any quality change except promotion; VERIFIED goes through assignVerifiedLocked. */
function assignNonVerifiedQuality(
  row: RagExperience,
  qualityStatus: RagQualityStatus,
): void {
  if (qualityStatus === RagQualityStatus.VERIFIED) {
    throw new Error('VERIFIED must be assigned through assignVerifiedLocked');
  }
  row.qualityStatus = qualityStatus;
}
