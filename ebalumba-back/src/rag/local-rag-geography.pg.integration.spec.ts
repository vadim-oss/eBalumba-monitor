/**
 * Real PostgreSQL check of Local RAG geography parity: a CURRENT
 * community claim auto-resolved by Local RAG keeps the trusted parent
 * geography, and the resulting threat event is found by its state in the
 * /threats/current query. Skipped unless POSTGRES_INTEGRATION_TEST=true; runs
 * only in its own it_* schema.
 */
import { assignLocationMentionRoles } from '../processing/claims/location-mention-roles';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import {
  ClaimLocationSource,
  MessageClass,
  MessageDecision,
  ProcessingPath,
  ProcessingStatus,
  RegionType,
  ResolutionMethod,
  SignalKind,
  SourceType,
  ThreatAction,
  ThreatScope,
  ThreatType,
  UnderstandingRunStatus,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { Source } from '../source/entities/source.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { ProcessingState } from '../processing/state/processing-state';
import { LocalRagResolutionNode } from '../processing/nodes/local-rag-resolution.node';
import { linkClaimsDeterministically } from '../processing/claims/link-claims';
import { locationFromHit } from '../processing/claims/location-from-hit';
import type { LocationMentionOccurrence } from '../processing/claims/location-mentions';
import type { ThreatMention } from '../processing/dictionaries/threat-keywords';
import { Region } from '../geo/entities/region.entity';
import type { IndexedLocationPhrase } from '../geo/location-alias-index';
import { administrativeChain } from '../geo/administrative-chain';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { ThreatEventEvidence } from '../threat/entities/threat-event-evidence.entity';
import { ThreatTypeConfig } from '../threat/entities/threat-type-config.entity';
import { SignalService } from '../threat/signal.service';
import { AggregationService } from '../threat/aggregation.service';
import { ThreatService } from '../threat/threat.service';
import { ConfidenceService } from '../threat/confidence.service';
import { EvidenceMerger } from '../threat/evidence-merger';
import { RagExperience } from './entities/rag-experience.entity';
import { RagCorpusState } from './entities/rag-corpus-state.entity';
import { RagShadowEvaluation } from './entities/rag-shadow-evaluation.entity';
import {
  ragExperienceRepositories,
  type RagExperienceRepositories,
} from './testing/rag-experience-repositories.fixture';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';
import { RagLocalResolutionService } from './rag-local-resolution.service';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import { l2Normalize } from '../ai/embeddings/embedding-vector';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
  DEFAULT_RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_TOP_K,
  DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
  DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
} from './rag.constants';
import { PROCESSING_PIPELINE_VERSION } from '../processing/pipeline-version';
import { validIntegrityRepresentation } from './dataset/fixtures/integrity-rows';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const enabled = pgEnv.enabled;
const SCHEMA = 'it_rag_geo_parity';

// Region ids are uuids.
const ARCADIA = randomUUID();
const HIGHMOOR_STATE = randomUUID();
const HIGHCRAG = randomUUID();
const SOUTHPORT_STATE = randomUUID();
const PORT_ALDIN = randomUUID();
const DONOR_STATE = randomUUID();
const DONOR_COUNTRY = randomUUID();
const TEXT_HIGHCRAG = 'Fire at Highcrag';
const TEXT_PORT_ALDIN = 'Fire at Port Aldin';

function vector(): number[] {
  const values = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  values[0] = 1;
  values[1] = 1;
  return l2Normalize(values);
}

describeWhen(enabled, SKIP_REASONS.postgres)(
  'Local RAG geography parity (PostgreSQL)',
  () => {
    let dataSource: DataSource;
    let repos: RagExperienceRepositories;
    let node: LocalRagResolutionNode;
    let signals: SignalService;
    let aggregation: AggregationService;
    let threats: ThreatService;
    let source: Source;
    const regions = new Map<string, Region>();
    const regionOf = (id: string): Region => {
      const found = regions.get(id);
      if (!found) {
        throw new Error(`Region ${id} is not seeded`);
      }
      return found;
    };

    const appConfig = {
      rag: {
        autoResolveEnabled: () => true,
        vectorAutoResolveThreshold: () => DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
        minVerifiedNeighbors: () => DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
        minSkeletonAgreement: () => DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
        topK: () => DEFAULT_RAG_TOP_K,
        retrievalMode: () => 'vector' as const,
        vectorAutoIgnoreThreshold: () => DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
        autoIgnoreMinVerifiedNeighbors: () =>
          DEFAULT_RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
        autoIgnoreMinClassAgreement: () =>
          DEFAULT_RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
      },
      ai: {
        embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
        embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
        embeddingProviderName: () => 'local-transformers',
      },
    } as unknown as AppConfig;

    beforeAll(async () => {
      dataSource = new DataSource({
        type: 'postgres',
        host: pgEnv.host,
        port: pgEnv.port,
        username: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
        schema: SCHEMA,
        // Unqualified coverage subqueries (FROM regions) resolve in the test schema.
        extra: { options: `-c search_path=${SCHEMA},public` },
        entities: [
          Source,
          RawMessage,
          MessageUnderstandingRun,
          RagExperience,
          RagCorpusState,
          RagShadowEvaluation,
          Region,
          Signal,
          ThreatEvent,
          ThreatEventEvidence,
          ThreatTypeConfig,
        ],
        synchronize: false,
      });
      await dataSource.initialize();
      await assertPgIntegrationExtensions(dataSource);
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();
      const [path] =
        await dataSource.query<Array<{ search_path: string }>>(
          'SHOW search_path',
        );
      expect(path?.search_path.startsWith(SCHEMA)).toBe(true);

      const corpus = new RagCorpusRevisionService(
        dataSource.getRepository(RagCorpusState),
      );
      repos = ragExperienceRepositories(dataSource, appConfig, corpus);
      const embeddings = {
        name: 'test-fixed-vector',
        embedQuery: async () => vector(),
        embedDocument: async () => vector(),
      };
      node = new LocalRagResolutionNode(
        new RagLocalResolutionService(
          repos.query,
          new RagTextCanonicalizer(),
          corpus,
          embeddings as never,
          appConfig,
        ),
        appConfig,
      );
      signals = new SignalService(
        dataSource.getRepository(Signal),
        dataSource.getRepository(Region),
      );
      aggregation = new AggregationService(
        dataSource.getRepository(ThreatEvent),
        dataSource.getRepository(ThreatTypeConfig),
        new EvidenceMerger(new ConfidenceService()),
      );
      threats = new ThreatService(
        dataSource.getRepository(ThreatEvent),
        dataSource.getRepository(ThreatTypeConfig),
      );

      const regionRepo = dataSource.getRepository(Region);
      for (const [id, type, parentId] of [
        [ARCADIA, RegionType.COUNTRY, null],
        [HIGHMOOR_STATE, RegionType.STATE, ARCADIA],
        [SOUTHPORT_STATE, RegionType.STATE, ARCADIA],
        [HIGHCRAG, RegionType.COMMUNITY, HIGHMOOR_STATE],
        [PORT_ALDIN, RegionType.COMMUNITY, SOUTHPORT_STATE],
      ] as Array<[string, RegionType, string | null]>) {
        regions.set(
          id,
          await regionRepo.save(
            regionRepo.create({ id, name: id, type, parentId }),
          ),
        );
      }
      await dataSource.getRepository(ThreatTypeConfig).save(
        dataSource.getRepository(ThreatTypeConfig).create({
          id: ThreatType.WILDFIRE,
          code: 'it-wildfire',
          parent: null,
          displayName: 'Wildfire',
          icon: 'local_fire_department',
          mapColor: '#000000',
          defaultSound: 'hazard_alarm',
          defaultTtlMinutes: 60,
          severity: 3,
          speechLabel: 'wildfire',
        }),
      );
      source = await dataSource.getRepository(Source).save(
        dataSource.getRepository(Source).create({
          name: 'it-geo-parity',
          type: SourceType.DATASET,
          externalId: `it-${randomUUID()}`,
          enabled: true,
          trustWeight: 0.5,
        }),
      );
      // Three VERIFIED neighbours whose claims carry a donor state that must never leak.
      for (const label of ['a', 'b', 'c']) {
        await verifiedNeighbour(label);
      }
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    async function rawMessage(text: string): Promise<RawMessage> {
      return dataSource.getRepository(RawMessage).save(
        dataSource.getRepository(RawMessage).create({
          sourceId: source.id,
          externalMessageId: `m-${randomUUID()}`,
          text,
          publishedAt: new Date(),
          receivedAt: new Date(),
          processingStatus: ProcessingStatus.PROCESSED,
        }),
      );
    }

    async function verifiedNeighbour(label: string): Promise<void> {
      const raw = await rawMessage(`neighbour ${label}`);
      const run = await dataSource.getRepository(MessageUnderstandingRun).save(
        dataSource.getRepository(MessageUnderstandingRun).create({
          rawMessageId: raw.id,
          status: UnderstandingRunStatus.COMPLETED,
          processingPath: ProcessingPath.DETERMINISTIC,
          pipelineVersion: PROCESSING_PIPELINE_VERSION,
          schemaVersion: '5',
          currentMessageSnapshot: {},
          resolvedClaims: [],
        }),
      );
      const representation = validIntegrityRepresentation();
      await repos.write.saveCandidateFromUnderstandingRun({
        messageUnderstandingRunId: run.id,
        rawMessageId: raw.id,
        sourceId: source.id,
        normalizedText: `neighbour ${label}`,
        canonicalText: 'Fire at COMMUNITY_1_1',
        contextRepresentation: 'Fire at COMMUNITY_1_1',
        contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
        contextHash: `h-${label}`,
        embedding: vector(),
        replyContextMetadata: null,
        processingPath: ProcessingPath.DETERMINISTIC,
        embeddingProvider: 'local-transformers',
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
        embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
        embeddingVersion: RAG_EMBEDDING_VERSION,
        canonicalizerVersion: RAG_CANONICALIZER_VERSION,
        skeletonVersion: RAG_SKELETON_VERSION,
        pipelineVersion: PROCESSING_PIPELINE_VERSION,
        schemaVersion: RAG_SCHEMA_VERSION,
        messageDecision: MessageDecision.ACTIONABLE,
        messageClass: MessageClass.THREAT,
        ...representation,
        resolvedClaims: representation.resolvedClaims.map((claim) => ({
          ...claim,
          location: {
            ...claim.location,
            countryId: DONOR_COUNTRY,
            stateId: DONOR_STATE,
          },
        })),
      });
      const experience = await dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ messageUnderstandingRunId: run.id });
      // Through the integrity gate, like every VERIFIED row.
      await repos.quality.markVerified(experience.id);
    }

    function aliasHit(
      communityId: string,
      stateId: string,
    ): IndexedLocationPhrase {
      return {
        origin: 'REGION_NAME',
        alias: null,
        region: regionOf(communityId),
        community: null,
        state: regionOf(stateId),
        country: regionOf(ARCADIA),
        normalizedPhrase: communityId,
        firstToken: communityId,
        // The live alias index attaches the proven chain; without it the
        // canonicalizer keeps the mention UNRESOLVED (fail-closed).
        administrative: administrativeChain(communityId, regions),
      };
    }

    /** The state the deterministic nodes leave for Local RAG: a resolved CURRENT mention. */
    async function stateFor(
      text: string,
      communityId: string,
      stateId: string,
      withHints: boolean,
    ) {
      const raw = await rawMessage(text);
      const state = new ProcessingState(raw);
      state.normalization.text = text;
      const locationStart = text.indexOf(' at ') + ' at '.length;
      const hit = aliasHit(communityId, stateId);
      // Roles as the alias step assigns them.
      const locationMentions: LocationMentionOccurrence[] =
        assignLocationMentionRoles(text, [
          {
            start: locationStart,
            end: text.length,
            text: text.slice(locationStart),
            normalizedPhrase: communityId,
            resolvedHit: hit,
            candidates: [hit],
          },
        ]);
      const threatMentions: ThreatMention[] = [
        {
          start: 0,
          end: 4,
          text: 'Fire',
          kind: SignalKind.THREAT,
          action: ThreatAction.START,
          threatType: ThreatType.WILDFIRE,
          infoHorizon: null,
          scopeHint: null,
          mentionedModels: [],
          matchedRule: 'it',
          priority: 1,
          specificity: 1,
        },
      ];
      state.extraction.locationMentions = locationMentions;
      state.extraction.threatMentions = threatMentions;
      // The real deterministic linker produces the trusted hints.
      state.claims.hints = withHints
        ? linkClaimsDeterministically({
            text,
            threatMentions,
            locationMentions,
            defaultLocation: null,
            countryLocation: null,
            usedDefaultRegion: false,
          }).claims
        : [];
      state.decision.deterministicFinalizationEligible = false;
      return { state, hit };
    }

    it('auto-resolves a CURRENT community with trusted parents and finds the event by its state', async () => {
      const { state, hit } = await stateFor(
        TEXT_HIGHCRAG,
        HIGHCRAG,
        HIGHMOOR_STATE,
        true,
      );
      expect(state.claims.hints[0]?.location).toEqual(locationFromHit(hit));

      await node.execute(state);

      expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LOCAL_RAG);
      expect(state.claims.resolved).toHaveLength(1);
      const claim = state.claims.resolved[0];
      expect(claim.locationSource).toBe(ClaimLocationSource.CURRENT);
      // Same geography the LLM path builds from the same alias hit.
      expect(claim.location).toEqual(locationFromHit(hit));
      expect(claim.location).toEqual({
        countryId: ARCADIA,
        stateId: HIGHMOOR_STATE,
        communityId: HIGHCRAG,
        settlementId: null,
      });

      const saved = await signals.persistFromState(state);
      expect(saved).toHaveLength(1);
      const results = await aggregation.aggregate(saved[0]);
      expect(results.length).toBeGreaterThan(0);

      const byState = await threats.findCurrent([HIGHMOOR_STATE]);
      const event = byState.find((item) => item.communityId === HIGHCRAG);
      expect(event).toMatchObject({
        scopeType: ThreatScope.COMMUNITY,
        countryId: ARCADIA,
        stateId: HIGHMOOR_STATE,
        communityId: HIGHCRAG,
      });
      const all = JSON.stringify(
        await dataSource.getRepository(ThreatEvent).find(),
      );
      expect(all).not.toContain(DONOR_STATE);
      expect(all).not.toContain(DONOR_COUNTRY);
    });

    it('keeps the previous community-only result without a trusted hint', async () => {
      const { state } = await stateFor(
        TEXT_PORT_ALDIN,
        PORT_ALDIN,
        SOUTHPORT_STATE,
        false,
      );

      await node.execute(state);

      expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LOCAL_RAG);
      expect(state.claims.resolved[0]?.location).toEqual({
        countryId: null,
        stateId: null,
        communityId: PORT_ALDIN,
        settlementId: null,
      });
      const saved = await signals.persistFromState(state);
      await aggregation.aggregate(saved[0]);

      expect(
        (await threats.findCurrent([PORT_ALDIN])).map(
          (item) => item.communityId,
        ),
      ).toContain(PORT_ALDIN);
      // Without parent geography the state filter does not find it.
      expect(
        (await threats.findCurrent([SOUTHPORT_STATE])).map(
          (item) => item.communityId,
        ),
      ).not.toContain(PORT_ALDIN);
    });
  },
);
