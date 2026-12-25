import { Injectable, Logger } from '@nestjs/common';
import { SignalKind, UnderstandingDownstreamStage } from '../common/enums';
import { serializeError } from '../common/logging/error-serialize';
import { SseService } from '../delivery/sse.service';
import { AggregationService } from '../threat/aggregation.service';
import type { Signal } from '../threat/entities/signal.entity';
import { InfoAggregationService } from '../threat/info-aggregation.service';
import { SignalService } from '../threat/signal.service';
import { MessageUnderstandingService } from './message-understanding.service';
import type { ProcessingState } from './state/processing-state';
import { UnknownTermService } from './unknown-mentions/unknown-term.service';

/** Announces one changed event to clients. */
type EventAnnouncement = () => Promise<void>;

/**
 * Strategy per `SignalKind`: which aggregate a signal feeds and how each
 * event it changed is announced.
 */
interface SignalAggregationStrategy {
  aggregate(
    signal: Signal,
    state: ProcessingState,
  ): Promise<EventAnnouncement[]>;
}

/**
 * A critical downstream stage failed; `stage` is recorded on the
 * understanding run so a retry knows where the message stopped.
 */
export class DownstreamPipelineError extends Error {
  constructor(
    readonly stage: UnderstandingDownstreamStage,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), {
      cause: cause instanceof Error ? cause : undefined,
    });
    this.name = 'DownstreamPipelineError';
  }
}

/** Stage to record for a downstream failure; untagged errors happened while persisting. */
export function downstreamFailureStage(
  error: unknown,
): UnderstandingDownstreamStage {
  return error instanceof DownstreamPipelineError
    ? error.stage
    : UnderstandingDownstreamStage.SIGNAL_PERSIST;
}

/**
 * Downstream publisher: turns an understood message into durable and
 * visible effects. Persists its Signals, aggregates each one through the
 * aggregation Strategy of its kind (THREAT -> ThreatEvent, INFO -> InfoEvent)
 * and announces changed events over SSE. Persist and aggregation are
 * critical (they throw `DownstreamPipelineError` tagged with the stage, and
 * the message is retried). SSE announcements are not: a failure is recorded
 * on the understanding run and logged, and never fails the message.
 * Unknown-term recording logs its own failures and never throws.
 */
@Injectable()
export class DownstreamPublisher {
  private readonly logger = new Logger(DownstreamPublisher.name);
  private readonly strategies: Record<SignalKind, SignalAggregationStrategy>;

  constructor(
    private readonly signals: SignalService,
    private readonly aggregation: AggregationService,
    private readonly infoAggregation: InfoAggregationService,
    private readonly sse: SseService,
    private readonly messageUnderstanding: MessageUnderstandingService,
    private readonly unknownTerms: UnknownTermService,
  ) {
    this.strategies = {
      [SignalKind.THREAT]: {
        aggregate: async (signal, state) => {
          const results = await this.aggregation.aggregate(signal);
          return results.map(({ event }) => {
            state.decision.threatEvents.push(event);
            return () => this.sse.publishThreatUpdated(event);
          });
        },
      },
      [SignalKind.INFO]: {
        aggregate: async (signal) => {
          const results = await this.infoAggregation.aggregate(signal);
          return results.map(
            ({ event }) =>
              () =>
                this.sse.publishInfoUpdated(event),
          );
        },
      },
    };
  }

  /** First publication of a fresh understanding run. */
  async publish(state: ProcessingState): Promise<void> {
    const signals = await this.critical(
      UnderstandingDownstreamStage.SIGNAL_PERSIST,
      () => this.signals.persistFromState(state),
    );
    await this.aggregateAndAnnounce(state, signals);
    await this.unknownTerms.recordFromState(state);
  }

  /**
   * Resumes a completed run whose downstream failed: signals that were
   * already persisted (and not retracted) are aggregated again instead of
   * being written twice, and the run's unknown terms are recorded (the
   * recording is idempotent per run); otherwise the run is published from
   * scratch.
   */
  async resume(state: ProcessingState): Promise<void> {
    const existing = await this.signals.findByRawMessageId(
      state.message.raw.id,
    );
    const live = existing.filter((signal) => signal.retractedAt == null);
    if (live.length === 0) {
      await this.publish(state);
      return;
    }
    state.decision.signals = live;
    await this.aggregateAndAnnounce(state, live);
    await this.unknownTerms.recordFromState(state);
  }

  async aggregateAndAnnounce(
    state: ProcessingState,
    signals: Signal[],
  ): Promise<void> {
    for (const signal of signals) {
      const strategy =
        signal.kind === SignalKind.INFO
          ? this.strategies[SignalKind.INFO]
          : this.strategies[SignalKind.THREAT];
      const announcements = await this.critical(
        UnderstandingDownstreamStage.AGGREGATION,
        () => strategy.aggregate(signal, state),
      );
      for (const announce of announcements) {
        await this.nonCritical(
          state,
          UnderstandingDownstreamStage.SSE,
          announce,
        );
      }
    }
  }

  private async critical<T>(
    stage: UnderstandingDownstreamStage,
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw new DownstreamPipelineError(stage, error);
    }
  }

  /** Runs a non-critical stage; nothing it or its failure record throws reaches the caller. */
  private async nonCritical(
    state: ProcessingState,
    stage: UnderstandingDownstreamStage,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'pipeline_downstream_noncritical_failed',
          rawMessageId: state.message.raw.id,
          stage,
          understandingRunId: state.message.runId,
          error: serializeError(error),
        }),
      );
      await this.recordNonCriticalFailure(state, stage, error);
    }
  }

  private async recordNonCriticalFailure(
    state: ProcessingState,
    stage: UnderstandingDownstreamStage,
    error: unknown,
  ): Promise<void> {
    if (!state.message.runId) {
      return;
    }
    try {
      await this.messageUnderstanding.recordDownstreamFailure(
        state.message.runId,
        stage,
        error,
      );
    } catch (recordError) {
      this.logger.error(
        JSON.stringify({
          event: 'pipeline_downstream_failure_record_failed',
          rawMessageId: state.message.raw.id,
          stage,
          understandingRunId: state.message.runId,
          error: serializeError(recordError),
        }),
      );
    }
  }
}
