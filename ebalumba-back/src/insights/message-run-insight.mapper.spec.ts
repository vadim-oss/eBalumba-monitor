import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  MovementDirection,
  ProcessingPath,
  ProcessingStatus,
  ResolutionMethod,
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatStatus,
  ThreatType,
  UnderstandingRunStatus,
} from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { LlmSkipReason } from '../processing/llm-skip-reason';
import type { Signal } from '../threat/entities/signal.entity';
import type { ThreatEvent } from '../threat/entities/threat-event.entity';
import {
  regionIdsOfMessageRun,
  toMessageRunInsightDto,
} from './message-run-insight.mapper';

const CODES: Record<string, string> = {
  'id-arcadia': 'ARCADIA',
  'id-westhaven': 'WESTHAVEN',
  'id-highmoor': 'HIGHMOOR',
  'id-lakeshire': 'LAKESHIRE',
  'id-harbour': 'LAKESHIRE_HARBOUR',
  'id-millbrook-w': 'WESTMOOR',
  'id-millbrook-h': 'CAIRNHILL',
};
const regionCode = (id: string | null | undefined) =>
  id ? (CODES[id] ?? null) : null;

const RAW = {
  id: 'raw-1',
  externalMessageId: '102',
  text: 'Hailstorm moving from Westhaven toward Lakeshire Harbour via Highmoor',
  processingStatus: ProcessingStatus.PROCESSED,
  editedAt: null,
} as RawMessage;

function mention(
  text: string,
  role: LocationMentionRole,
  regionIds: string[],
): Record<string, unknown> {
  return {
    text,
    role,
    regionId: regionIds.length === 1 ? regionIds[0] : null,
    regionIds,
    start: 0,
    end: text.length,
  };
}

const CLAIM = {
  index: 0,
  kind: SignalKind.THREAT,
  action: ThreatAction.START,
  threatType: ThreatType.STORM_HAIL,
  locationMention: {
    text: 'lakeshire harbour',
    start: 39,
    end: 56,
    role: LocationMentionRole.TARGET,
  },
  location: {
    countryId: 'id-arcadia',
    stateId: 'id-lakeshire',
    communityId: 'id-harbour',
    settlementId: null,
  },
  evidenceText: 'hailstorm moving from westhaven toward lakeshire harbour',
  locationConfidence: 0.9,
  threatConfidence: 0.88,
  relationConfidence: 0.9,
  totalConfidence: 0.528,
  reasoningSummary: 'one_threat_many_locations',
  movementDirection: MovementDirection.EAST,
  locationSource: ClaimLocationSource.CURRENT,
  contextRelation: ClaimContextRelation.NONE,
  mentionedModels: [],
};

function run(
  overrides: Partial<MessageUnderstandingRun> = {},
): MessageUnderstandingRun {
  return {
    id: 'run-1',
    status: UnderstandingRunStatus.COMPLETED,
    processingPath: ProcessingPath.DETERMINISTIC,
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    claimsLinkReason: 'deterministic_claims',
    deterministicFinalizationReason: 'deterministic_claims',
    inputContractId: null,
    contractMatched: false,
    contractValidated: false,
    llmProvider: null,
    llmModel: null,
    llmSkipReason: null,
    ragGateDecision: null,
    ragGateReasons: null,
    extractionSnapshot: {
      deterministicClaimRejection: null,
      locationMentions: [
        mention('westhaven', LocationMentionRole.ORIGIN, ['id-westhaven']),
        mention('lakeshire harbour', LocationMentionRole.TARGET, [
          'id-harbour',
        ]),
        mention('highmoor', LocationMentionRole.VIA, ['id-highmoor']),
      ],
    },
    resolvedClaims: [CLAIM],
    ...overrides,
  } as MessageUnderstandingRun;
}

const SIGNAL = {
  id: 'signal-1',
  kind: SignalKind.THREAT,
  action: ThreatAction.START,
  threatType: ThreatType.STORM_HAIL,
  resolutionMethod: ResolutionMethod.DETERMINISTIC,
  totalConfidence: 0.528,
  locationSource: ClaimLocationSource.CURRENT,
  countryIds: ['id-arcadia'],
  stateIds: ['id-lakeshire'],
  communityIds: ['id-harbour'],
  retractedAt: null,
  retractionReason: null,
} as unknown as Signal;

const EVENT = {
  id: 'event-1',
  status: ThreatStatus.ACTIVE,
  version: 1,
  confidence: 0.528,
} as ThreatEvent;

describe('toMessageRunInsightDto', () => {
  it('reports the matched input contract id as the contract code', () => {
    const dto = toMessageRunInsightDto({
      raw: RAW,
      sourceExternalId: 'northfield-watch',
      run: run({
        inputContractId: 'WIRE_STATUS_V1',
        contractMatched: true,
        contractValidated: true,
      }),
      signals: [],
      eventsBySignal: new Map(),
      regionCode,
    });

    expect(dto.run?.contract).toEqual({
      code: 'WIRE_STATUS_V1',
      matched: true,
      validated: true,
    });
  });

  it('shows the route roles, the claim, the signal and its event by region code', () => {
    const dto = toMessageRunInsightDto({
      raw: RAW,
      sourceExternalId: 'northfield-watch',
      run: run(),
      signals: [SIGNAL],
      eventsBySignal: new Map([['signal-1', [EVENT]]]),
      regionCode,
    });

    expect(dto.run?.locationMentions).toEqual([
      {
        text: 'westhaven',
        role: LocationMentionRole.ORIGIN,
        regionCode: 'WESTHAVEN',
        candidateRegionCodes: ['WESTHAVEN'],
      },
      {
        text: 'lakeshire harbour',
        role: LocationMentionRole.TARGET,
        regionCode: 'LAKESHIRE_HARBOUR',
        candidateRegionCodes: ['LAKESHIRE_HARBOUR'],
      },
      {
        text: 'highmoor',
        role: LocationMentionRole.VIA,
        regionCode: 'HIGHMOOR',
        candidateRegionCodes: ['HIGHMOOR'],
      },
    ]);
    expect(dto.run?.claims).toEqual([
      {
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_HAIL,
        role: LocationMentionRole.TARGET,
        mention: 'lakeshire harbour',
        regionCode: 'LAKESHIRE_HARBOUR',
        locationSource: ClaimLocationSource.CURRENT,
        contextRelation: ClaimContextRelation.NONE,
        movementDirection: MovementDirection.EAST,
      },
    ]);
    expect(dto.signals).toEqual([
      expect.objectContaining({
        id: 'signal-1',
        resolutionMethod: ResolutionMethod.DETERMINISTIC,
        regionCodes: ['LAKESHIRE_HARBOUR'],
        retracted: false,
        threatEvents: [
          {
            id: 'event-1',
            status: ThreatStatus.ACTIVE,
            version: 1,
            confidence: 0.528,
          },
        ],
      }),
    ]);
    expect(dto).toMatchObject({
      rawMessageId: 'raw-1',
      sourceExternalId: 'northfield-watch',
      edited: false,
    });
  });

  it('shows the gate rejection and every candidate of a tied place', () => {
    const dto = toMessageRunInsightDto({
      raw: RAW,
      sourceExternalId: 'harbour-neighbours',
      run: run({
        messageDecision: MessageDecision.UNRESOLVED,
        llmSkipReason: LlmSkipReason.AI_DISABLED,
        resolvedClaims: [],
        extractionSnapshot: {
          deterministicClaimRejection: 'AMBIGUOUS_LOCATION',
          locationMentions: [
            mention('millbrook', LocationMentionRole.TARGET, [
              'id-millbrook-w',
              'id-millbrook-h',
            ]),
          ],
        },
      }),
      signals: [],
      eventsBySignal: new Map(),
      regionCode,
    });

    expect(dto.run).toMatchObject({
      messageDecision: MessageDecision.UNRESOLVED,
      deterministicGateRejection: 'AMBIGUOUS_LOCATION',
      llm: { provider: null, skipReason: 'ai_disabled' },
      locationMentions: [
        {
          text: 'millbrook',
          regionCode: null,
          candidateRegionCodes: ['WESTMOOR', 'CAIRNHILL'],
        },
      ],
      claims: [],
    });
    expect(dto.signals).toEqual([]);
  });

  it('marks retracted signals and edited messages', () => {
    const dto = toMessageRunInsightDto({
      raw: { ...RAW, editedAt: new Date() },
      sourceExternalId: null,
      run: null,
      signals: [
        {
          ...SIGNAL,
          retractedAt: new Date(),
          retractionReason: SignalRetractionReason.SOURCE_MESSAGE_EDITED,
        },
      ],
      eventsBySignal: new Map(),
      regionCode,
    });

    expect(dto.edited).toBe(true);
    expect(dto.run).toBeNull();
    expect(dto.signals[0]).toMatchObject({
      retracted: true,
      retractionReason: SignalRetractionReason.SOURCE_MESSAGE_EDITED,
      threatEvents: [],
    });
  });

  it('tolerates an extraction snapshot it cannot read', () => {
    const dto = toMessageRunInsightDto({
      raw: RAW,
      sourceExternalId: null,
      run: run({ extractionSnapshot: 'not an object' }),
      signals: [],
      eventsBySignal: new Map(),
      regionCode,
    });

    expect(dto.run?.locationMentions).toEqual([]);
    expect(dto.run?.deterministicGateRejection).toBeNull();
  });
});

describe('regionIdsOfMessageRun', () => {
  it('collects mention candidates, claim places and signal places once each', () => {
    expect(regionIdsOfMessageRun(run(), [SIGNAL]).sort()).toEqual(
      [
        'id-arcadia',
        'id-harbour',
        'id-highmoor',
        'id-lakeshire',
        'id-westhaven',
      ].sort(),
    );
    expect(regionIdsOfMessageRun(null, [])).toEqual([]);
  });
});
