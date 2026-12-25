import {
  InputContractKind,
  MessageClass,
  MessageDecision,
  MessageOrigin,
  RagShadowGateDecision,
  ResolutionMethod,
  SourceType,
} from '../../common/enums';
import type { UnknownMention } from '../unknown-mentions/unknown-mention';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { Source } from '../../source/entities/source.entity';
import type { Signal } from '../../threat/entities/signal.entity';
import type { ThreatEvent } from '../../threat/entities/threat-event.entity';
import type { LocationAlias } from '../../geo/entities/location-alias.entity';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import type {
  DeterministicExtraction,
  ThreatMention,
} from '../dictionaries/threat-keywords';
import type { LocationResolutionSnapshot } from '../location-resolution';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { LocationMentionOccurrence } from '../claims/location-mentions';
import type { RejectedClaimSnapshot } from '../claims/rejected-claim';
import type { LlmSkipReason } from '../llm-skip-reason';
import type { DeterministicClaimRejection } from '../claims/deterministic-claim-gate';
import type { StructureHints } from '../contracts/structure-hints';
import type { StructureParseResult } from '../contracts/structure-parse.types';
import type { SymbolMention } from '../semantic/source-emoji';
import type { InfoWindow } from '../claims/info-window';
import { DEFAULT_SOURCE_WEIGHT } from '../claims/claim-confidence';

export type ReplyParentStatus = 'none' | 'resolved' | 'missing' | 'skipped';

export type ReplyChainStopReason =
  'ROOT' | 'MISSING' | 'SKIPPED' | 'MAX_DEPTH' | 'MAX_CHARS' | 'CYCLE';

export interface RawMessageReplyContext {
  rawMessageId: string;
  externalMessageId: string;
  text: string;
  publishedAt: Date;
  depth: number;
  relation: 'REPLY';
  locationMentions: LocationMentionOccurrence[];
}

/** The message being understood, its source and its run record. */
export class MessageState {
  /** LIVE limits the LLM to fresh messages; BULK (demo ingestion, reprocessing, CLI) does not. */
  origin: MessageOrigin;
  /** The message's source as loaded when the run started; null when unknown. */
  source: Source | null = null;
  sourceType: SourceType | null = null;
  sourceIsOfficial = false;
  sourceWeight = DEFAULT_SOURCE_WEIGHT;
  /**
   * Optional fallback from sources.default_region_id. Used only when the
   * message text itself does not name a place.
   */
  defaultRegionId: string | null = null;
  /** Id of the persisted understanding run; null until it is recorded. */
  runId: string | null = null;

  constructor(readonly raw: RawMessage) {
    this.origin = raw.ingestOrigin ?? MessageOrigin.LIVE;
  }
}

/** The bounded reply-ancestor chain loaded for context (never a claim source). */
export class ReplyState {
  chain: RawMessageReplyContext[] = [];
  stopReason: ReplyChainStopReason | null = null;
  truncated = false;
  totalChars = 0;
  missingAncestor = false;
  parentStatus: ReplyParentStatus = 'none';
}

/** Normalized text and the source-scoped semantic view of it. */
export class NormalizationState {
  text = '';
  textHash = '';
  hashtags: string[] = [];
  semanticText = '';
  symbolMentions: SymbolMention[] = [];
  sourceNamespace: string | null = null;
  sourceEmojiTokens: string[] = [];
}

/** What the deterministic dictionaries found in the text. */
export class ExtractionState {
  deterministic: DeterministicExtraction | null = null;
  threatMentions: ThreatMention[] = [];
  locationMentions: LocationMentionOccurrence[] = [];
  unknownMentions: UnknownMention[] = [];
  /** Time window the text states for informational claims; null when none or unclear. */
  infoWindow: InfoWindow | null = null;
}

/** Alias lookup hits and the resolved (or ambiguous) locations. */
export class LocationState {
  aliasHits: LocationAlias[] = [];
  ambiguousAliasHits: LocationAlias[] = [];
  hits: IndexedLocationPhrase[] = [];
  ambiguousHits: IndexedLocationPhrase[] = [];
  resolution: LocationResolutionSnapshot | null = null;
  usedDefaultRegion = false;
  defaultClaimLocation: ResolvedClaim['location'] | null = null;
  countryClaimLocation: ResolvedClaim['location'] | null = null;
}

/** Outcome of the local verified-experience resolver; all null when it did not run. */
export class RagState {
  decision: RagShadowGateDecision | null = null;
  reasons: string[] = [];
  corpusRevision: number | null = null;
  evaluatorVersion: string | null = null;
  gateConfigHash: string | null = null;
  neighbors: Array<{ experienceId: string; score: number }> = [];
  durationMs: number | null = null;
}

/** Deterministic claim hints and the final resolved / rejected claims. */
export class ClaimsState {
  resolved: ResolvedClaim[] = [];
  rejected: RejectedClaimSnapshot[] = [];
  hints: ResolvedClaim[] = [];
  needLlm = false;
  linkReason = '';
  /** Why free text was not finalized by the deterministic claim gate; null when it was or the gate did not run. */
  gateRejection: DeterministicClaimRejection | null = null;
}

/** The message-level verdict, how it was reached, and the signals it produced. */
export class DecisionState {
  messageDecision: MessageDecision = MessageDecision.UNRESOLVED;
  messageClass: MessageClass = MessageClass.UNCERTAIN;
  confidence = 0;
  evidence = '';
  resolutionMethod: ResolutionMethod = ResolutionMethod.RULE;
  deterministicFinalizationEligible = false;
  deterministicFinalizationReason = 'not_evaluated';
  signals: Signal[] = [];
  threatEvents: ThreatEvent[] = [];
}

/** LLM usage for this run. */
export class LlmState {
  used = false;
  /** Set once the claim-linking call was attempted, whether or not it answered. */
  claimLinkingInvoked = false;
  /** Why the LLM was needed but gave no answer; null when not skipped. */
  skipReason: LlmSkipReason | null = null;
  /** Provider and model that actually answered (the fallback may answer). */
  provider: string | null = null;
  model: string | null = null;
  /** Totals of the run's LLM requests, see `LlmCallUsage`. */
  calls = 0;
  cacheHits = 0;
  fallbackUses = 0;
  budgetWaits = 0;
  budgetWaitMs = 0;
  batchSize: number | null = null;
}

/** Wall time of one visited graph node. */
export interface NodeDuration {
  node: string;
  ms: number;
}

/** Wall time of every graph node the run visited, in visiting order. */
export class TimingState {
  nodeDurations: NodeDuration[] = [];
}

/** Trusted input contract match, parse diagnostics and contract claims. */
export class ContractState {
  kind: InputContractKind = InputContractKind.FREE_TEXT;
  id: string | null = null;
  version: string | null = null;
  matchedDefinitionId: string | null = null;
  matched = false;
  validated = false;
  supportsReplySemantics = false;
  claims: ResolvedClaim[] = [];
  parserKey: string | null = null;
  parserVersion: string | null = null;
  parserDiagnostics: string[] = [];
  unconsumedTextLength = 0;
  parseResult: StructureParseResult | null = null;
  structureHints: StructureHints | null = null;
}

/**
 * State of one understanding run, grouped into value objects by the pipeline
 * stage that owns them. Nodes mutate the groups of the state they are given;
 * `clone()` copies every group and every array inside a group, so a node
 * working on a clone cannot change what an earlier state recorded. Domain
 * objects held by the groups (the raw message, source, claims, entities) are
 * shared, not copied.
 */
export class ProcessingState {
  readonly message: MessageState;
  readonly reply: ReplyState;
  readonly normalization: NormalizationState;
  readonly extraction: ExtractionState;
  readonly location: LocationState;
  readonly rag: RagState;
  readonly claims: ClaimsState;
  readonly decision: DecisionState;
  readonly llm: LlmState;
  readonly contract: ContractState;
  readonly timing: TimingState;

  constructor(
    rawMessage: RawMessage,
    groups: ProcessingStateGroups = freshProcessingStateGroups(rawMessage),
  ) {
    this.message = groups.message;
    this.reply = groups.reply;
    this.normalization = groups.normalization;
    this.extraction = groups.extraction;
    this.location = groups.location;
    this.rag = groups.rag;
    this.claims = groups.claims;
    this.decision = groups.decision;
    this.llm = groups.llm;
    this.contract = groups.contract;
    this.timing = groups.timing;
  }

  clone(): ProcessingState {
    return new ProcessingState(this.message.raw, {
      message: copyGroup(this.message),
      reply: copyGroup(this.reply),
      normalization: copyGroup(this.normalization),
      extraction: copyGroup(this.extraction),
      location: copyGroup(this.location),
      rag: copyGroup(this.rag),
      claims: copyGroup(this.claims),
      decision: copyGroup(this.decision),
      llm: copyGroup(this.llm),
      contract: copyGroup(this.contract),
      timing: copyGroup(this.timing),
    });
  }
}

type ProcessingStateGroups = Pick<
  ProcessingState,
  | 'message'
  | 'reply'
  | 'normalization'
  | 'extraction'
  | 'location'
  | 'rag'
  | 'claims'
  | 'decision'
  | 'llm'
  | 'contract'
  | 'timing'
>;

function freshProcessingStateGroups(
  rawMessage: RawMessage,
): ProcessingStateGroups {
  return {
    message: new MessageState(rawMessage),
    reply: new ReplyState(),
    normalization: new NormalizationState(),
    extraction: new ExtractionState(),
    location: new LocationState(),
    rag: new RagState(),
    claims: new ClaimsState(),
    decision: new DecisionState(),
    llm: new LlmState(),
    contract: new ContractState(),
    timing: new TimingState(),
  };
}

function copyGroup<T extends object>(group: T): T {
  const copy = Object.create(Object.getPrototypeOf(group) as object) as T;
  for (const [key, value] of Object.entries(group)) {
    (copy as Record<string, unknown>)[key] = Array.isArray(value)
      ? [...(value as unknown[])]
      : value;
  }
  return copy;
}
