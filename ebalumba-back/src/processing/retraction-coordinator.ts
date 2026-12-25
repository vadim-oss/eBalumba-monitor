import { Injectable, Logger } from '@nestjs/common';
import { SignalRetractionReason } from '../common/enums';
import { serializeError } from '../common/logging/error-serialize';
import { SseService } from '../delivery/sse.service';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { InfoEvent } from '../threat/entities/info-event.entity';
import type { ThreatEvent } from '../threat/entities/threat-event.entity';
import { InfoAggregationService } from '../threat/info-aggregation.service';
import { ThreatRetractionService } from '../threat/threat-retraction.service';

/**
 * Retraction coordinator: withdraws everything one raw message contributed
 * (its threat signals and info items) and announces every event that changed
 * exactly once over SSE. Retraction never aggregates new evidence, and a
 * failed SSE publish is logged without undoing the retraction: clients catch
 * up through `GET /threats/current`.
 */
@Injectable()
export class RetractionCoordinator {
  private readonly logger = new Logger(RetractionCoordinator.name);

  constructor(
    private readonly retraction: ThreatRetractionService,
    private readonly infoAggregation: InfoAggregationService,
    private readonly sse: SseService,
  ) {}

  async retractSignals(
    rawMessage: RawMessage,
    reason: SignalRetractionReason,
  ): Promise<void> {
    const events = await this.retraction.retractFromRawMessage(
      rawMessage.id,
      reason,
    );
    await this.publishEach(
      events,
      (event) => this.sse.publishThreatUpdated(event),
      (event, error) => ({
        event: 'source_message_retract_publish_failed',
        threatEventId: event.id,
        error,
      }),
    );
    const infoEvents = await this.infoAggregation.retractFromRawMessage(
      rawMessage.id,
      reason,
    );
    await this.publishEach(
      infoEvents,
      (event) => this.sse.publishInfoUpdated(event),
      (event, error) => ({
        event: 'source_message_info_retract_publish_failed',
        infoEventId: event.id,
        error,
      }),
    );
    this.logger.log(
      JSON.stringify({
        event: 'source_message_signals_retracted',
        reason,
        rawMessageId: rawMessage.id,
        threatEvents: events.length,
      }),
    );
  }

  private async publishEach<E extends ThreatEvent | InfoEvent>(
    events: E[],
    publish: (event: E) => Promise<void>,
    failure: (event: E, error: unknown) => Record<string, unknown>,
  ): Promise<void> {
    for (const event of uniqueById(events)) {
      try {
        await publish(event);
      } catch (error) {
        this.logger.error(
          JSON.stringify(failure(event, serializeError(error))),
        );
      }
    }
  }
}

function uniqueById<E extends { id: string }>(events: E[]): E[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    if (seen.has(event.id)) {
      return false;
    }
    seen.add(event.id);
    return true;
  });
}
