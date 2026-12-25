import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
} from '../../common/enums';
import {
  LinkedClaimItemSchema,
  type LinkedClaimItem,
} from '../../ai/schemas/claim-linking.schema';
import {
  CLAIM_EVIDENCE_MAX_CHARS,
  type ResolvedClaim,
} from '../../ai/schemas/resolved-claim.schema';
import type { ProcessingState } from '../../processing/state/processing-state';
import { linkLabeledClaims } from '../dataset/label-validation';
import { messageLevelLabelViolation } from '../dataset/message-level-label';
import { RELATION_CONFIDENCE } from '../../processing/claims/claim-confidence';
import type { LabeledClaim, MessageLabel } from './labeled-message';

export const CORPUS_LABEL_REASONING = 'reviewed corpus label';

export type CorpusLabelResult =
  { ok: true; claims: ResolvedClaim[] } | { ok: false; reasons: string[] };

/**
 * Resolves a reviewed label against the message's real processing state with
 * the dataset label validation (the checks live claim linking applies to a
 * model answer) and the message-level label rule. A label that names a
 * region the message does not mention, a VIA/ORIGIN place as the claim
 * location, a reply ancestor that is not there, or a decision that disagrees
 * with its claims is refused with the reasons.
 */
export function resolveCorpusLabel(input: {
  label: MessageLabel;
  text: string;
  state: ProcessingState;
  regionIdOf: (code: string) => string | null;
}): CorpusLabelResult {
  const items: LinkedClaimItem[] = [];
  const reasons: string[] = [];
  input.label.claims.forEach((claim, index) => {
    const item = linkedItemOf(claim, input);
    const parsed = LinkedClaimItemSchema.safeParse(item);
    if (!parsed.success) {
      reasons.push(
        `claim ${index}: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
      );
      return;
    }
    items.push(parsed.data);
  });
  if (reasons.length > 0) {
    return { ok: false, reasons };
  }
  const { claims, rejected } = linkLabeledClaims(items, input.state);
  for (const item of rejected) {
    reasons.push(`claim ${item.index}: ${item.rejectionReason}`);
  }
  const violation = messageLevelLabelViolation({
    messageDecision: input.label.messageDecision,
    messageClass: input.label.messageClass,
    resolvedClaims: claims,
  });
  if (violation) {
    reasons.push(violation);
  }
  return reasons.length > 0 ? { ok: false, reasons } : { ok: true, claims };
}

function linkedItemOf(
  claim: LabeledClaim,
  input: {
    text: string;
    state: ProcessingState;
    regionIdOf: (code: string) => string | null;
  },
): LinkedClaimItem {
  const reply = replyProvenanceOf(claim, input.state);
  return {
    kind: claim.kind,
    action: claim.action,
    threatType: claim.threatType,
    locationMentionText: claim.mention,
    regionId: input.regionIdOf(claim.region),
    evidenceText: input.text.slice(0, CLAIM_EVIDENCE_MAX_CHARS),
    // A reviewed label pairs threat and place explicitly.
    relationConfidence: RELATION_CONFIDENCE.EXPLICIT_PAIR,
    reasoningSummary: CORPUS_LABEL_REASONING,
    unresolved: false,
    locationRole: LocationMentionRole.TARGET,
    movementDirection: claim.movementDirection,
    locationSource: claim.locationSource,
    contextRelation: claim.contextRelation,
    replyDepth: reply.replyDepth,
    contextRawMessageId: reply.contextRawMessageId,
    infoHorizon: claim.infoHorizon,
    earliestMinutes: claim.earliestMinutes,
    latestMinutes: claim.latestMinutes,
    mentionedModels: [],
  };
}

/**
 * A claim that reads its place from, or continues, a reply ancestor names
 * that ancestor by depth; its raw message id comes from the loaded chain.
 */
function replyProvenanceOf(
  claim: LabeledClaim,
  state: ProcessingState,
): { replyDepth: number | null; contextRawMessageId: string | null } {
  const fromReply = claim.locationSource === ClaimLocationSource.REPLY;
  if (!fromReply && claim.contextRelation === ClaimContextRelation.NONE) {
    return { replyDepth: null, contextRawMessageId: null };
  }
  const replyDepth = claim.replyDepth ?? 1;
  const ancestor = state.reply.chain.find((item) => item.depth === replyDepth);
  return { replyDepth, contextRawMessageId: ancestor?.rawMessageId ?? null };
}
