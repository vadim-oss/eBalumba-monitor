/**
 * Aggregation on real PostgreSQL: the advisory lock serialises two signals of
 * one identity into one event, and the match filter keeps a community
 * signal out of a state-wide event, and an ACTIVE event whose TTL ran out
 * before the expiration pass marked it STALE is not joined. Skipped unless
 * POSTGRES_INTEGRATION_TEST=true; runs only in its own it_* schema.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';

import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import {
  ProcessingStatus,
  ResolutionMethod,
  SignalKind,
  SourceType,
  ThreatAction,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { describeWhen } from '../common/testing/describe-when';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { Source } from '../source/entities/source.entity';
import { AggregationService } from './aggregation.service';
import { ConfidenceService } from './confidence.service';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import { EvidenceMerger } from './evidence-merger';

const pgEnv = postgresIntegrationEnv();
const SCHEMA = 'it_threat_aggregation';

const ARCADIA = randomUUID();
const SOUTHPORT_STATE = randomUUID();
const PORT_ALDIN = randomUUID();
const HAVENFORD = randomUUID();

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'AggregationService on PostgreSQL',
  () => {
    let dataSource: DataSource;
    let aggregation: AggregationService;
    let source: Source;

    beforeAll(async () => {
      dataSource = new DataSource({
        type: 'postgres',
        host: pgEnv.host,
        port: pgEnv.port,
        username: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
        schema: SCHEMA,
        entities: [
          Source,
          RawMessage,
          MessageUnderstandingRun,
          Signal,
          ThreatEvent,
          ThreatEventEvidence,
          ThreatTypeConfig,
        ],
        synchronize: false,
      });
      await dataSource.initialize();
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();

      aggregation = new AggregationService(
        dataSource.getRepository(ThreatEvent),
        dataSource.getRepository(ThreatTypeConfig),
        new EvidenceMerger(new ConfidenceService()),
      );
      const types = dataSource.getRepository(ThreatTypeConfig);
      await types.save(
        types.create({
          id: ThreatType.STORM_WIND,
          code: 'it-storm-wind',
          parent: null,
          displayName: 'High winds',
          icon: 'air',
          mapColor: '#000000',
          defaultSound: 'hazard_alarm',
          defaultTtlMinutes: 45,
          severity: 2,
          speechLabel: 'high winds',
        }),
      );
      const sources = dataSource.getRepository(Source);
      source = await sources.save(
        sources.create({
          name: 'it-aggregation',
          type: SourceType.DATASET,
          externalId: `it-${randomUUID()}`,
          enabled: true,
          trustWeight: 0.5,
        }),
      );
    });

    beforeEach(async () => {
      for (const entity of [ThreatEventEvidence, ThreatEvent]) {
        await dataSource
          .getRepository(entity)
          .createQueryBuilder()
          .delete()
          .execute();
      }
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    async function storedSignal(place: {
      stateIds: string[];
      communityIds: string[];
    }): Promise<Signal> {
      const rawMessages = dataSource.getRepository(RawMessage);
      const raw = await rawMessages.save(
        rawMessages.create({
          sourceId: source.id,
          externalMessageId: `m-${randomUUID()}`,
          text: 'High winds over Port Aldin',
          publishedAt: new Date(),
          receivedAt: new Date(),
          processingStatus: ProcessingStatus.PROCESSED,
        }),
      );
      const signals = dataSource.getRepository(Signal);
      return signals.save(
        signals.create({
          rawMessageId: raw.id,
          claimFingerprint: `fp-${randomUUID()}`,
          evidenceText: raw.text,
          kind: SignalKind.THREAT,
          action: ThreatAction.START,
          threatType: ThreatType.STORM_WIND,
          countryIds: [ARCADIA],
          sourceConfidence: 0.5,
          locationConfidence: 0.9,
          threatConfidence: 0.9,
          totalConfidence: 0.45,
          resolutionMethod: ResolutionMethod.RULE,
          ...place,
        }),
      );
    }

    it('aggregates two concurrent signals of one identity into one event', async () => {
      const place = { stateIds: [SOUTHPORT_STATE], communityIds: [PORT_ALDIN] };
      const [first, second] = await Promise.all([
        storedSignal(place),
        storedSignal(place),
      ]);

      const results = await Promise.all([
        aggregation.aggregate(first),
        aggregation.aggregate(second),
      ]);

      const eventIds = new Set(results.flat().map(({ event }) => event.id));
      expect(eventIds.size).toBe(1);
      const [eventId] = eventIds;
      const event = await dataSource
        .getRepository(ThreatEvent)
        .findOneByOrFail({ id: eventId });
      expect(event).toMatchObject({
        status: ThreatStatus.ACTIVE,
        scopeType: ThreatScope.COMMUNITY,
        communityId: PORT_ALDIN,
        version: 2,
      });
      const evidence = await dataSource
        .getRepository(ThreatEventEvidence)
        .findBy({ threatEventId: eventId });
      expect(evidence.map((row) => row.signalId).sort()).toEqual(
        [first.id, second.id].sort(),
      );
    });

    it('opens a new event instead of joining an ACTIVE event whose TTL ran out', async () => {
      const place = { stateIds: [SOUTHPORT_STATE], communityIds: [PORT_ALDIN] };
      const [first] = await aggregation.aggregate(await storedSignal(place));
      const expiredAt = new Date(Date.now() - 2 * 60 * 60_000);
      await dataSource
        .getRepository(ThreatEvent)
        .update(
          { id: first.event.id },
          { startedAt: expiredAt, lastEvidenceAt: expiredAt },
        );

      const [next] = await aggregation.aggregate(await storedSignal(place));

      expect(next?.created).toBe(true);
      expect(next?.event.id).not.toBe(first.event.id);
      const expired = await dataSource
        .getRepository(ThreatEvent)
        .findOneByOrFail({ id: first.event.id });
      expect(expired).toMatchObject({
        status: ThreatStatus.ACTIVE,
        version: 1,
        lastEvidenceAt: expiredAt,
      });
    });

    it('does not join a community signal to a state-wide event', async () => {
      const stateWide = await storedSignal({
        stateIds: [SOUTHPORT_STATE],
        communityIds: [],
      });
      const [stateResult] = await aggregation.aggregate(stateWide);
      expect(stateResult?.event.scopeType).toBe(ThreatScope.STATE);

      const community = await storedSignal({
        stateIds: [SOUTHPORT_STATE],
        communityIds: [HAVENFORD],
      });
      const [communityResult] = await aggregation.aggregate(community);

      expect(communityResult?.created).toBe(true);
      expect(communityResult?.event.id).not.toBe(stateResult?.event.id);
      const stateEvent = await dataSource
        .getRepository(ThreatEvent)
        .findOneByOrFail({ id: stateResult?.event.id });
      expect(stateEvent).toMatchObject({ version: 1, communityId: null });
    });
  },
);
