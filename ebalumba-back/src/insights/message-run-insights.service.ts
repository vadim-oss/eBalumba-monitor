import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Region } from '../geo/entities/region.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { Source } from '../source/entities/source.entity';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatEventEvidence } from '../threat/entities/threat-event-evidence.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import type { MessageRunInsightDto } from './dto/message-run-insight.dto';
import {
  regionIdsOfMessageRun,
  toMessageRunInsightDto,
} from './message-run-insight.mapper';

/**
 * Read model of how one stored message was understood: the current run
 * (path, decision, gate rejection, contract, LLM and RAG outcome, location
 * roles, claims) and every signal it produced with the events it feeds.
 */
@Injectable()
export class MessageRunInsightsService {
  constructor(
    @InjectRepository(RawMessage)
    private readonly rawMessages: Repository<RawMessage>,
    @InjectRepository(Source)
    private readonly sources: Repository<Source>,
    @InjectRepository(MessageUnderstandingRun)
    private readonly runs: Repository<MessageUnderstandingRun>,
    @InjectRepository(Signal)
    private readonly signals: Repository<Signal>,
    @InjectRepository(ThreatEventEvidence)
    private readonly evidence: Repository<ThreatEventEvidence>,
    @InjectRepository(ThreatEvent)
    private readonly events: Repository<ThreatEvent>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  /** Null when no message with that id is stored. */
  async forMessage(rawMessageId: string): Promise<MessageRunInsightDto | null> {
    const raw = await this.rawMessages.findOne({ where: { id: rawMessageId } });
    if (!raw) {
      return null;
    }
    const [source, run, signals] = await Promise.all([
      this.sources.findOne({ where: { id: raw.sourceId } }),
      this.runs.findOne({
        where: { rawMessageId, supersededByRunId: IsNull() },
        order: { createdAt: 'DESC' },
      }),
      this.signals.find({
        where: { rawMessageId },
        order: { createdAt: 'ASC', claimIndex: 'ASC' },
      }),
    ]);
    const [eventsBySignal, codes] = await Promise.all([
      this.eventsBySignal(signals),
      this.regionCodes(regionIdsOfMessageRun(run, signals)),
    ]);
    return toMessageRunInsightDto({
      raw,
      sourceExternalId: source?.externalId ?? null,
      run,
      signals,
      eventsBySignal,
      regionCode: (id) => (id ? (codes.get(id) ?? null) : null),
    });
  }

  private async eventsBySignal(
    signals: Signal[],
  ): Promise<Map<string, ThreatEvent[]>> {
    const result = new Map<string, ThreatEvent[]>();
    if (signals.length === 0) {
      return result;
    }
    const links = await this.evidence.find({
      where: { signalId: In(signals.map((signal) => signal.id)) },
    });
    const eventIds = [...new Set(links.map((link) => link.threatEventId))];
    const events =
      eventIds.length > 0
        ? await this.events.find({ where: { id: In(eventIds) } })
        : [];
    const byId = new Map(events.map((event) => [event.id, event]));
    for (const link of links) {
      const event = byId.get(link.threatEventId);
      if (event) {
        result.set(link.signalId, [
          ...(result.get(link.signalId) ?? []),
          event,
        ]);
      }
    }
    return result;
  }

  private async regionCodes(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) {
      return new Map();
    }
    const rows = await this.regions.find({
      where: { id: In(ids) },
      select: { id: true, code: true },
    });
    return new Map(
      rows
        .filter((row): row is Region & { code: string } => row.code != null)
        .map((row) => [row.id, row.code]),
    );
  }
}
