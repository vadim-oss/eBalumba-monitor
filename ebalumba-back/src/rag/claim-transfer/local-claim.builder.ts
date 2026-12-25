import {
  ClaimContextRelation,
  ClaimLocationSource,
  MovementDirection,
  SignalKind,
  ThreatAction,
} from '../../common/enums';
import {
  CLAIM_EVIDENCE_MAX_CHARS,
  CLAIM_REASONING_MAX_CHARS,
} from '../../ai/schemas/resolved-claim.schema';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { calculateSignalConfidence } from '../../common/scoring/confidence-formula';
import type { VerifiedExperienceHit } from '../verified-experience-hit';
import {
  occurrencesOf,
  type ClaimSkeletonItem,
  type LocationPlaceholderMapping,
} from '../claim-skeleton';
import { bindDonorAntecedent } from '../claim-context-binding';
import type {
  ClaimTransferContext,
  ClaimTransferStrategy,
  LocationAllowlist,
  ReplyProvenance,
  TransferStep,
  TransferTarget,
} from './claim-transfer.strategy';
import {
  exactReplyItem,
  rejected,
  selectReplyProvenance,
} from './claim-transfer.shared';

export interface LocalClaimInput {
  index: number;
  item: ClaimSkeletonItem;
  donorClaim: ResolvedClaim | undefined;
  neighbourMap: LocationPlaceholderMapping;
  queryMap: LocationPlaceholderMapping;
  allowlist: LocationAllowlist;
  currentMessageText: string;
  currentRawMessageId: string | null;
  deterministicHints: ResolvedClaim[];
  mentionedModels: string[];
  sourceWeight: number;
  minConsensusScore: number;
  neighbors: VerifiedExperienceHit[];
  usedOccurrences: Map<string, number>;
}

export type LocalClaimResult =
  | { ok: true; claim: ResolvedClaim; placeholder: string | null }
  | { ok: false; reasons: string[] };

/**
 * Rebuilds one donor skeleton item as a claim of the current message. The
 * steps shared by every location source (placeholder provenance, antecedent
 * remap for REROUTE/CONTINUATION, direction, confidence) run here; the
 * source-specific mapping comes from `strategy`. The first failing step
 * decides the reasons.
 */
export function buildLocalClaim(
  strategy: ClaimTransferStrategy,
  input: LocalClaimInput,
): LocalClaimResult {
  const placeholder = input.item.locationPlaceholder;
  const context: ClaimTransferContext = {
    item: input.item,
    placeholder,
    queryMeta: placeholder ? input.queryMap[placeholder] : undefined,
    allowlist: input.allowlist,
    currentRawMessageId: input.currentRawMessageId,
    deterministicHints: input.deterministicHints,
    usedOccurrences: input.usedOccurrences,
  };
  const placeholderCheck = checkQueryPlaceholder(strategy, context);
  if (!placeholderCheck.ok) {
    return placeholderCheck;
  }
  const target = strategy.mapTarget(context);
  if (!target.ok) {
    return target;
  }
  const antecedent = remapAntecedentIfNeeded(input);
  if (!antecedent.ok) {
    return antecedent;
  }
  const hint = matchingHint(input.deterministicHints, input.item, input.index);
  const direction = movementDirectionOf(input.item, hint);
  if (!direction.ok) {
    return direction;
  }
  const window = infoWindowCheck(input, hint);
  if (!window.ok) {
    return window;
  }
  const mention = strategy.locationMention(context, antecedent.value);
  const location = strategy.location(context, target.value.regionId, mention);
  return {
    ok: true,
    claim: assembleClaim(input, {
      hint,
      target: target.value,
      antecedent: antecedent.value,
      direction: direction.value,
      mention,
      location,
    }),
    placeholder,
  };
}

/** The placeholder must exist in the current message and appear there with this item's source. */
function checkQueryPlaceholder(
  strategy: ClaimTransferStrategy,
  context: ClaimTransferContext,
): TransferStep<null> {
  if (!context.placeholder) {
    return { ok: true, value: null };
  }
  if (!context.queryMeta) {
    return strategy.requiresQueryPlaceholder
      ? rejected('EXTRA_LOC')
      : { ok: true, value: null };
  }
  const querySources = new Set(
    occurrencesOf(context.queryMeta).map((item) => item.provenance),
  );
  if (querySources.size > 0 && !querySources.has(strategy.source)) {
    return rejected('LOC_PROVENANCE_MISMATCH');
  }
  return { ok: true, value: null };
}

function remapAntecedentIfNeeded(
  input: LocalClaimInput,
): TransferStep<ReplyProvenance | null> {
  const relation = input.item.contextRelation;
  if (
    relation !== ClaimContextRelation.REROUTE &&
    relation !== ClaimContextRelation.CONTINUATION
  ) {
    return { ok: true, value: null };
  }
  return remapAntecedent(input);
}

/**
 * The donor's antecedent (the reply message a REROUTE/CONTINUATION refers
 * to) mapped to the current reply chain through the shared placeholder.
 * Every donor-side failure (conflicting, missing or unbound antecedent) is a
 * SOURCE_MISMATCH here.
 */
function remapAntecedent(
  input: LocalClaimInput,
): TransferStep<ReplyProvenance | null> {
  const donor = bindDonorAntecedent(
    input.item,
    input.donorClaim,
    input.neighbourMap,
  );
  if (!donor.ok) {
    return rejected('SOURCE_MISMATCH');
  }
  const remapped = selectReplyProvenance(
    input.queryMap[donor.placeholder],
    donor.replyDepth,
  );
  if (
    !remapped ||
    !exactReplyItem(input.allowlist, remapped.rawMessageId, remapped.replyDepth)
  ) {
    return rejected('SOURCE_MISMATCH');
  }
  return { ok: true, value: remapped };
}

/**
 * The deterministic hint for a skeleton item: the hint at the same index
 * when kind and action agree, else the first hint that agrees on kind,
 * action, type and location source. Informational rules rarely state an
 * action (`weather service issued an advisory` is UNKNOWN until linked), so
 * an INFO hint with an UNKNOWN action agrees with any INFO item action.
 */
function matchingHint(
  hints: ResolvedClaim[],
  item: ClaimSkeletonItem,
  index: number,
): ResolvedClaim | null {
  const byIndex = hints[index];
  if (byIndex && byIndex.kind === item.kind && actionsAgree(byIndex, item)) {
    return byIndex;
  }
  return (
    hints.find(
      (hint) =>
        hint.kind === item.kind &&
        actionsAgree(hint, item) &&
        hint.threatType === item.threatType &&
        (hint.locationSource ?? ClaimLocationSource.CURRENT) ===
          item.locationSource,
    ) ?? null
  );
}

function actionsAgree(hint: ResolvedClaim, item: ClaimSkeletonItem): boolean {
  return (
    hint.action === item.action ||
    (item.kind === SignalKind.INFO && hint.action === ThreatAction.UNKNOWN)
  );
}

/**
 * The time window of an INFO claim belongs to the message, not to the
 * neighbours: it comes from the current message's deterministic hint. When a
 * consensus neighbour's claim had a window and the current extraction found
 * none, transferring the claim would silently drop it, so the transfer is
 * refused (INFO_WINDOW_UNREPRODUCED) and the message goes on to the LLM.
 */
function infoWindowCheck(
  input: LocalClaimInput,
  hint: ResolvedClaim | null,
): TransferStep<null> {
  if (input.item.kind !== SignalKind.INFO || hasInfoWindow(hint)) {
    return { ok: true, value: null };
  }
  const neighbourClaims = [
    input.donorClaim,
    ...input.neighbors.map((hit) => claimAt(hit, input.index)),
  ];
  return neighbourClaims.some(hasInfoWindow)
    ? rejected('INFO_WINDOW_UNREPRODUCED')
    : { ok: true, value: null };
}

function hasInfoWindow(claim: ResolvedClaim | null | undefined): boolean {
  return claim?.earliestMinutes != null || claim?.latestMinutes != null;
}

function claimAt(
  hit: VerifiedExperienceHit,
  index: number,
): ResolvedClaim | undefined {
  return Array.isArray(hit.resolvedClaims)
    ? (hit.resolvedClaims[index] as ResolvedClaim | undefined)
    : undefined;
}

/** The skeleton's direction; a deterministic hint fills a gap but may not contradict it. */
function movementDirectionOf(
  item: ClaimSkeletonItem,
  hint: ResolvedClaim | null,
): TransferStep<MovementDirection | null> {
  const skeletonDirection = item.movementDirection ?? null;
  const hintDirection = hint?.movementDirection ?? null;
  if (
    skeletonDirection &&
    hintDirection &&
    skeletonDirection !== hintDirection
  ) {
    return rejected('MOVEMENT_DIRECTION_CONFLICT');
  }
  return { ok: true, value: skeletonDirection ?? hintDirection };
}

function assembleClaim(
  input: LocalClaimInput,
  parts: {
    hint: ResolvedClaim | null;
    target: TransferTarget;
    antecedent: ReplyProvenance | null;
    direction: MovementDirection | null;
    mention: ResolvedClaim['locationMention'];
    location: ResolvedClaim['location'];
  },
): ResolvedClaim {
  const { item } = input;
  const provenance = parts.antecedent ?? parts.target.replyProvenance;
  return {
    index: input.index,
    kind: item.kind,
    action: item.action,
    threatType: item.threatType,
    locationMention: parts.mention,
    location: parts.location,
    evidenceText: clip(input.currentMessageText, CLAIM_EVIDENCE_MAX_CHARS),
    ...claimConfidences(input, parts.hint),
    reasoningSummary: clip(
      localRagReasoning(input.neighbors),
      CLAIM_REASONING_MAX_CHARS,
    ),
    movementDirection: parts.direction,
    locationSource: item.locationSource,
    contextRelation: item.contextRelation,
    replyDepth: provenance?.replyDepth ?? null,
    contextRawMessageId: provenance?.rawMessageId ?? null,
    ...infoTiming(item, parts.hint),
    mentionedModels: [...input.mentionedModels],
  };
}

/**
 * Relation confidence is the weakest consensus score; location and threat
 * confidence come from a matching deterministic hint when there is one.
 */
function claimConfidences(
  input: LocalClaimInput,
  hint: ResolvedClaim | null,
): Pick<
  ResolvedClaim,
  | 'locationConfidence'
  | 'threatConfidence'
  | 'relationConfidence'
  | 'totalConfidence'
> {
  const consensusScore = clamp(input.minConsensusScore);
  const locationConfidence = hint?.locationConfidence ?? consensusScore;
  const threatConfidence = hint?.threatConfidence ?? consensusScore;
  return {
    locationConfidence,
    threatConfidence,
    relationConfidence: consensusScore,
    totalConfidence: calculateSignalConfidence({
      sourceWeight: input.sourceWeight,
      locationConfidence,
      threatConfidence,
      relationConfidence: consensusScore,
    }),
  };
}

/** Horizon from the skeleton and time window from the hint; INFO claims only. */
function infoTiming(
  item: ClaimSkeletonItem,
  hint: ResolvedClaim | null,
): Pick<ResolvedClaim, 'infoHorizon' | 'earliestMinutes' | 'latestMinutes'> {
  if (item.kind !== SignalKind.INFO) {
    return { infoHorizon: null, earliestMinutes: null, latestMinutes: null };
  }
  return {
    infoHorizon: item.infoHorizon,
    earliestMinutes: hint?.earliestMinutes ?? null,
    latestMinutes: hint?.latestMinutes ?? null,
  };
}

function localRagReasoning(neighbors: VerifiedExperienceHit[]): string {
  const scores = neighbors
    .map((hit) => `${hit.experienceId}:${hit.score.toFixed(3)}`)
    .join(',');
  return `LOCAL_RAG ${scores}`;
}

function clip(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}
