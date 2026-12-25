import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ProcessingStatus,
  SignalRetractionReason,
  UnderstandingRunStatus,
} from '../common/enums';
import {
  serializeError,
  wrapExternalError,
} from '../common/logging/error-serialize';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { shouldWaitForMissingReplyParent } from './claims/reply-context-routing';
import {
  DownstreamPublisher,
  downstreamFailureStage,
} from './downstream-publisher';
import type { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { LlmUnavailableError } from './llm-freshness';
import { LocalRagContractViolation } from './local-rag-contract-violation';
import { MessageUnderstandingService } from './message-understanding.service';
import { RawMessageProcessingLock } from './raw-message-processing-lock';
import {
  InvalidStoredRunError,
  restoreProcessingStateFromRun,
} from './restore-processing-state';
import { RetractionCoordinator } from './retraction-coordinator';
import {
  type RetryOutcome,
  type RetrySchedule,
  clearedRetrySchedule,
  evaluateFailedRetry,
  retryScopeFor,
  scheduleAfterFailure,
} from './retry-policy';
import type { ProcessingState } from './state/processing-state';
import {
  UnderstandingPipeline,
  type UnderstandingOptions,
} from './understanding.pipeline';

/**
 * Facade over message processing: the single entry point for ingestion, the
 * failed-message retry worker and reply-context reprocessing. Every call
 * holds the per-message processing lock and coordinates the parts in order:
 * `UnderstandingPipeline` (what the message says), the understanding run
 * record, `DownstreamPublisher` (signals, events, SSE),
 * `RetractionCoordinator` (withdrawing earlier output) and the pure retry
 * policy. The facade alone owns the `RawMessage` processing status and its
 * retry schedule: nodes report verdicts (a missing reply parent) and the
 * facade writes the status they imply.
 */
@Injectable()
export class ThreatGraph {
  private readonly logger = new Logger(ThreatGraph.name);

  constructor(
    private readonly pipeline: UnderstandingPipeline,
    private readonly publisher: DownstreamPublisher,
    private readonly retractions: RetractionCoordinator,
    private readonly messageUnderstanding: MessageUnderstandingService,
    @InjectRepository(RawMessage)
    private readonly rawMessages: Repository<RawMessage>,
    private readonly processingLock: RawMessageProcessingLock,
  ) {}

  async run(rawMessage: RawMessage): Promise<ProcessingState> {
    return this.processingLock.withLock(rawMessage.id, () =>
      this.executeLocked(rawMessage),
    );
  }

  /**
   * `origin` overrides the stored message origin for this run: a BULK
   * origin keeps the LLM for messages older than the freshness window.
   */
  async reprocess(
    rawMessage: RawMessage,
    reason: SignalRetractionReason,
    options: UnderstandingOptions = {},
  ): Promise<ProcessingState> {
    return this.processingLock.withLock(rawMessage.id, async () => {
      await this.retractions.retractSignals(rawMessage, reason);
      return this.executeLocked(rawMessage, options);
    });
  }

  async retryFailed(
    rawMessage: RawMessage,
    options: { ignoreBackoff?: boolean } = {},
  ): Promise<RetryOutcome | void> {
    return this.processingLock.withLock(rawMessage.id, () =>
      this.retryFailedLocked(rawMessage, options),
    );
  }

  /**
   * Retract every Signal produced by this raw message without marking the
   * message SKIPPED, under the message's processing lock. The lock is not
   * re-entrant: code already holding it calls the coordinator directly.
   */
  async retractSignals(
    rawMessage: RawMessage,
    reason: SignalRetractionReason,
  ): Promise<void> {
    await this.processingLock.withLock(rawMessage.id, () =>
      this.retractions.retractSignals(rawMessage, reason),
    );
  }

  /**
   * A source deletion cannot invent a new location; it only retracts events
   * that this raw message opened or updated. Runs under the message's
   * processing lock, so it never interleaves with a run of the same message.
   */
  async retract(rawMessage: RawMessage): Promise<void> {
    await this.processingLock.withLock(rawMessage.id, () =>
      this.retractLocked(rawMessage),
    );
  }

  private async retractLocked(rawMessage: RawMessage): Promise<void> {
    await this.retractions.retractSignals(
      rawMessage,
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    rawMessage.processingStatus = ProcessingStatus.SKIPPED;
    await this.rawMessages.save(rawMessage);
    this.logger.log(
      JSON.stringify({
        event: 'source_message_retracted',
        rawMessageId: rawMessage.id,
      }),
    );
  }

  private async executeLocked(
    rawMessage: RawMessage,
    options: UnderstandingOptions = {},
  ): Promise<ProcessingState> {
    const startedAt = Date.now();
    let understood = false;
    let state: ProcessingState | undefined;
    try {
      await this.markProcessing(rawMessage);
      const understoodState = await this.pipeline.run(rawMessage, options);
      state = understoodState;
      const waiting = shouldWaitForMissingReplyParent(
        state.reply.parentStatus,
        state.claims.resolved,
      );
      await this.messageUnderstanding.recordFromState(state, {
        status: understandingRunStatus(waiting),
        durationMs: Date.now() - startedAt,
      });
      understood = true;
      await this.publishOrFail(state, async () => {
        await this.publisher.publish(understoodState);
        rawMessage.processingStatus = waiting
          ? ProcessingStatus.MISSING_REPLY_CONTEXT
          : ProcessingStatus.PROCESSED;
        applyRetrySchedule(rawMessage, clearedRetrySchedule());
        await this.rawMessages.save(rawMessage);
      });
      this.logCompleted(state);
      return state;
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'pipeline_failed',
          rawMessageId: rawMessage.id,
          sourceId: rawMessage.sourceId,
          understood,
          error: serializeError(error),
        }),
      );
      if (!understood) {
        await this.recordFailedRun(
          rawMessage,
          error,
          Date.now() - startedAt,
          state,
        );
      }
      throw wrapExternalError(
        `Threat pipeline failed (rawMessageId=${rawMessage.id}): ${errorMessage(error)}`,
        error,
      );
    }
  }

  private async retryFailedLocked(
    rawMessage: RawMessage,
    options: { ignoreBackoff?: boolean },
  ): Promise<RetryOutcome | void> {
    const latest = await this.reload(rawMessage);
    const verdict = evaluateFailedRetry(latest, options);
    if (verdict === 'exhausted') {
      this.logger.warn(
        JSON.stringify({
          event: 'pipeline_retry_exhausted',
          rawMessageId: latest.id,
          retryCount: latest.retryCount,
        }),
      );
    }
    if (verdict !== 'due') {
      return;
    }
    const run = await this.messageUnderstanding.findCurrentRun(latest.id);
    if (run && retryScopeFor(run.status) === 'downstream') {
      return {
        scope: 'downstream',
        state: await this.retryDownstream(latest, run),
      };
    }
    await this.retractions.retractSignals(
      latest,
      SignalRetractionReason.REPROCESSED,
    );
    return { scope: 'full', state: await this.executeLocked(latest) };
  }

  private async retryDownstream(
    rawMessage: RawMessage,
    run: MessageUnderstandingRun,
  ): Promise<ProcessingState> {
    await this.markProcessing(rawMessage);
    const startedAt = Date.now();
    try {
      const state = restoreProcessingStateFromRun(rawMessage, run);
      await this.publishOrFail(state, async () => {
        await this.publisher.resume(state);
        await this.messageUnderstanding.clearDownstreamFailure(run.id);
        applyRetrySchedule(rawMessage, clearedRetrySchedule());
        rawMessage.processingStatus = ProcessingStatus.PROCESSED;
        await this.rawMessages.save(rawMessage);
      });
      return state;
    } catch (error) {
      if (error instanceof InvalidStoredRunError) {
        await this.recordFailedRun(rawMessage, error, Date.now() - startedAt);
      }
      this.logger.error(
        JSON.stringify({
          event: 'pipeline_retry_downstream_failed',
          rawMessageId: rawMessage.id,
          understandingRunId: run.id,
          error: serializeError(error),
          durationMs: Date.now() - startedAt,
        }),
      );
      throw wrapExternalError(
        `Threat pipeline retry failed (rawMessageId=${rawMessage.id}): ${errorMessage(error)}`,
        error,
      );
    }
  }

  /**
   * Runs downstream work, the final status write included; when it fails the
   * failure stage is recorded on the run and the message becomes FAILED with
   * its next retry scheduled, so a row never stays PROCESSING after a
   * successful publish whose status write failed.
   */
  private async publishOrFail(
    state: ProcessingState,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      await this.failDownstream(state, error);
      throw error;
    }
  }

  private async failDownstream(
    state: ProcessingState,
    error: unknown,
  ): Promise<void> {
    const stage = downstreamFailureStage(error);
    if (state.message.runId) {
      await this.messageUnderstanding.recordDownstreamFailure(
        state.message.runId,
        stage,
        error,
      );
    }
    state.message.raw.processingStatus = ProcessingStatus.FAILED;
    applyRetrySchedule(
      state.message.raw,
      scheduleAfterFailure(state.message.raw.retryCount),
    );
    await this.rawMessages.save(state.message.raw);
    this.logger.error(
      JSON.stringify({
        event: 'pipeline_downstream_failed',
        rawMessageId: state.message.raw.id,
        stage,
        understandingRunId: state.message.runId,
        error: serializeError(error),
      }),
    );
  }

  private async recordFailedRun(
    rawMessage: RawMessage,
    error: unknown,
    durationMs: number,
    state?: ProcessingState,
  ): Promise<void> {
    try {
      const fromError =
        error instanceof LocalRagContractViolation ||
        error instanceof LlmUnavailableError
          ? error.processingState
          : state;
      await this.messageUnderstanding.recordFailure(
        rawMessage,
        error,
        durationMs,
        fromError,
      );
      rawMessage.processingStatus = ProcessingStatus.FAILED;
      applyRetrySchedule(
        rawMessage,
        scheduleAfterFailure(rawMessage.retryCount),
      );
      await this.rawMessages.save(rawMessage);
    } catch (recordError) {
      this.logger.error(
        JSON.stringify({
          event: 'understanding_run_record_failed',
          rawMessageId: rawMessage.id,
          error: serializeError(recordError),
        }),
      );
    }
  }

  private async markProcessing(rawMessage: RawMessage): Promise<void> {
    rawMessage.processingStatus = ProcessingStatus.PROCESSING;
    await this.rawMessages.update(
      { id: rawMessage.id },
      { processingStatus: ProcessingStatus.PROCESSING },
    );
  }

  private async reload(rawMessage: RawMessage): Promise<RawMessage> {
    return (
      (await this.rawMessages.findOne({
        where: { id: rawMessage.id },
      })) ?? rawMessage
    );
  }

  private logCompleted(state: ProcessingState): void {
    this.logger.log(
      JSON.stringify({
        event: 'pipeline_completed',
        rawMessageId: state.message.raw.id,
        resolutionMethod: state.decision.resolutionMethod,
        llmUsed: state.llm.used,
        claims: state.claims.resolved.length,
        signals: state.decision.signals.length,
        threatTypes: state.claims.resolved.map((claim) => claim.threatType),
        actions: state.claims.resolved.map((claim) => claim.action),
      }),
    );
  }
}

function understandingRunStatus(
  waitingForReplyParent: boolean,
): UnderstandingRunStatus {
  return waitingForReplyParent
    ? UnderstandingRunStatus.MISSING_REPLY_CONTEXT
    : UnderstandingRunStatus.COMPLETED;
}

function applyRetrySchedule(
  rawMessage: RawMessage,
  schedule: RetrySchedule,
): void {
  rawMessage.retryCount = schedule.retryCount;
  rawMessage.nextRetryAt = schedule.nextRetryAt;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
