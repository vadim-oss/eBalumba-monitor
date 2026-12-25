import { z } from 'zod';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { LocationMentionRole } from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import { parseResolvedClaims } from '../processing/contracts/trusted-input-contract';
import type { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import type { Signal } from '../threat/entities/signal.entity';
import type { ThreatEvent } from '../threat/entities/threat-event.entity';
import type {
  ClaimInsightDto,
  LocationMentionInsightDto,
  MessageRunInsightDto,
  RunInsightDto,
} from './dto/message-run-insight.dto';
import type { SignalInsightDto } from './dto/signal-insight.dto';

/** Region id -> seed code; null for an unknown or missing id. */
export type RegionCodeOf = (id: string | null | undefined) => string | null;

export interface MessageRunInsightInput {
  raw: RawMessage;
  sourceExternalId: string | null;
  run: MessageUnderstandingRun | null;
  signals: Signal[];
  /** Threat events per signal id (evidence links). */
  eventsBySignal: ReadonlyMap<string, ThreatEvent[]>;
  regionCode: RegionCodeOf;
}

/** The parts of the stored extraction snapshot this view reads. */
const extractionSnapshotSchema = z.object({
  deterministicClaimRejection: z.string().nullable().optional(),
  locationMentions: z
    .array(
      z.object({
        text: z.string(),
        role: z.nativeEnum(LocationMentionRole),
        regionId: z.string().nullable().optional(),
        regionIds: z.array(z.string()).optional(),
      }),
    )
    .optional(),
});

type ExtractionSnapshot = z.infer<typeof extractionSnapshotSchema>;

function extractionOf(run: MessageUnderstandingRun): ExtractionSnapshot {
  const parsed = extractionSnapshotSchema.safeParse(run.extractionSnapshot);
  return parsed.success ? parsed.data : {};
}

/** Every id a view of this message may need a region code for. */
export function regionIdsOfMessageRun(
  run: MessageUnderstandingRun | null,
  signals: Signal[],
): string[] {
  const ids = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (id) {
      ids.add(id);
    }
  };
  if (run) {
    for (const mention of extractionOf(run).locationMentions ?? []) {
      add(mention.regionId);
      mention.regionIds?.forEach(add);
    }
    for (const claim of parseResolvedClaims(run.resolvedClaims)) {
      add(claim.location.communityId);
      add(claim.location.stateId);
      add(claim.location.countryId);
    }
  }
  for (const signal of signals) {
    [...signal.communityIds, ...signal.stateIds, ...signal.countryIds].forEach(
      add,
    );
  }
  return [...ids];
}

export function toMessageRunInsightDto(
  input: MessageRunInsightInput,
): MessageRunInsightDto {
  const { raw, run, regionCode } = input;
  return {
    rawMessageId: raw.id,
    sourceExternalId: input.sourceExternalId,
    externalMessageId: raw.externalMessageId,
    text: raw.text,
    processingStatus: raw.processingStatus,
    edited: raw.editedAt != null,
    run: run ? toRunInsightDto(run, regionCode) : null,
    signals: input.signals.map((signal) =>
      toSignalInsightDto(
        signal,
        input.eventsBySignal.get(signal.id) ?? [],
        regionCode,
      ),
    ),
  };
}

function toRunInsightDto(
  run: MessageUnderstandingRun,
  regionCode: RegionCodeOf,
): RunInsightDto {
  const extraction = extractionOf(run);
  return {
    id: run.id,
    status: run.status,
    processingPath: run.processingPath,
    messageDecision: run.messageDecision,
    messageClass: run.messageClass,
    claimsLinkReason: run.claimsLinkReason,
    finalizationReason: run.deterministicFinalizationReason,
    deterministicGateRejection: extraction.deterministicClaimRejection ?? null,
    contract: {
      code: run.inputContractId,
      matched: run.contractMatched,
      validated: run.contractValidated,
    },
    llm: {
      provider: run.llmProvider,
      model: run.llmModel,
      skipReason: run.llmSkipReason,
    },
    rag: {
      decision: run.ragGateDecision,
      reasons: run.ragGateReasons ?? [],
    },
    locationMentions: (extraction.locationMentions ?? []).map(
      (mention): LocationMentionInsightDto => ({
        text: mention.text,
        role: mention.role,
        regionCode: regionCode(mention.regionId),
        candidateRegionCodes: codesOf(mention.regionIds ?? [], regionCode),
      }),
    ),
    claims: parseResolvedClaims(run.resolvedClaims).map((claim) =>
      toClaimInsightDto(claim, regionCode),
    ),
  };
}

function toClaimInsightDto(
  claim: ResolvedClaim,
  regionCode: RegionCodeOf,
): ClaimInsightDto {
  const { location } = claim;
  return {
    kind: claim.kind,
    action: claim.action,
    threatType: claim.threatType,
    role: claim.locationMention.role,
    mention: claim.locationMention.text,
    regionCode: regionCode(
      location.communityId ?? location.stateId ?? location.countryId,
    ),
    locationSource: claim.locationSource,
    contextRelation: claim.contextRelation,
    movementDirection: claim.movementDirection,
  };
}

function toSignalInsightDto(
  signal: Signal,
  events: ThreatEvent[],
  regionCode: RegionCodeOf,
): SignalInsightDto {
  const placed =
    signal.communityIds.length > 0
      ? signal.communityIds
      : signal.stateIds.length > 0
        ? signal.stateIds
        : signal.countryIds;
  return {
    id: signal.id,
    kind: signal.kind,
    action: signal.action,
    threatType: signal.threatType,
    resolutionMethod: signal.resolutionMethod,
    totalConfidence: signal.totalConfidence,
    locationSource: signal.locationSource,
    regionCodes: codesOf(placed, regionCode),
    retracted: signal.retractedAt != null,
    retractionReason: signal.retractionReason,
    threatEvents: events.map((event) => ({
      id: event.id,
      status: event.status,
      version: event.version,
      confidence: event.confidence,
    })),
  };
}

function codesOf(ids: readonly string[], regionCode: RegionCodeOf): string[] {
  return ids
    .map((id) => regionCode(id))
    .filter((code): code is string => code != null);
}
