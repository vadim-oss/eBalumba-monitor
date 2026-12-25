import {
  ClaimLocationSource,
  isMovementDirection,
  LocationMentionRole,
  MovementDirection,
  SignalKind,
  ThreatType,
} from '../../common/enums';
import type { ProcessingState } from '../../processing/state/processing-state';
import type { ResolvedClaim } from '../schemas/resolved-claim.schema';
import { CLAIM_EVIDENCE_MAX_CHARS } from '../schemas/resolved-claim.schema';
import type { LinkedClaimItem } from '../schemas/claim-linking.schema';
import {
  hasClaimLocation,
  locationConfidenceOf,
} from '../../processing/claims/location-from-hit';
import type { LocationMentionOccurrence } from '../../processing/claims/location-mentions';
import { resolveClaimMovementDirection } from '../../processing/claims/movement-direction';
import { replyProvenance } from './claim-linking.context';
import type { AcceptedLinkedClaim } from './claim-linking.prepare';
import { THREAT_CONFIDENCE } from '../../processing/claims/claim-confidence';

export function uniqueDirectionTargetMentions(
  mentions: Array<LocationMentionOccurrence | null>,
): LocationMentionOccurrence[] {
  const seen = new Set<string>();
  const unique: LocationMentionOccurrence[] = [];
  for (const mention of mentions) {
    if (mention?.start == null) {
      continue;
    }
    const key = `${mention.start}:${mention.end}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(mention);
  }
  return unique.sort((left, right) => left.start - right.start);
}

export function toResolvedLinkedClaim(
  entry: AcceptedLinkedClaim,
  state: ProcessingState,
  directionTargetMentions: LocationMentionOccurrence[],
): ResolvedClaim {
  const { item, index, location, locationSource, contextRelation } = entry;
  const provenance = replyProvenance(
    state,
    item,
    locationSource,
    contextRelation,
  );
  return {
    index,
    kind: item.kind,
    action: item.action,
    threatType: threatTypeOf(item),
    locationMention: locationMentionOf(entry),
    location,
    evidenceText: clip(item.evidenceText),
    locationConfidence: locationConfidenceOf(
      location,
      !hasClaimLocation(location),
      locationSource === ClaimLocationSource.DEFAULT,
    ),
    threatConfidence:
      item.threatType && item.threatType !== ThreatType.UNKNOWN
        ? THREAT_CONFIDENCE.KNOWN_TYPE
        : THREAT_CONFIDENCE.UNKNOWN_TYPE,
    relationConfidence: item.relationConfidence,
    totalConfidence: 0,
    reasoningSummary: clip(item.reasoningSummary) || 'claim_linking_agent',
    movementDirection: movementDirectionOf(
      entry,
      state,
      directionTargetMentions,
    ),
    locationSource,
    contextRelation,
    replyDepth: provenance.replyDepth,
    contextRawMessageId: provenance.contextRawMessageId,
    infoHorizon: item.infoHorizon ?? null,
    earliestMinutes: item.earliestMinutes ?? null,
    latestMinutes: item.latestMinutes ?? null,
    mentionedModels: item.mentionedModels ?? [],
  };
}

function threatTypeOf(item: LinkedClaimItem): ResolvedClaim['threatType'] {
  return (
    item.threatType ??
    (item.kind === SignalKind.INFO ? null : ThreatType.UNKNOWN)
  );
}

function locationMentionOf(
  entry: AcceptedLinkedClaim,
): ResolvedClaim['locationMention'] {
  const { item, mention } = entry;
  const fromReply = entry.locationSource === ClaimLocationSource.REPLY;
  return {
    text: mention?.text ?? item.locationMentionText,
    start: fromReply ? null : (mention?.start ?? null),
    end: fromReply ? null : (mention?.end ?? null),
    role: LocationMentionRole.TARGET,
  };
}

function movementDirectionOf(
  entry: AcceptedLinkedClaim,
  state: ProcessingState,
  directionTargetMentions: LocationMentionOccurrence[],
): MovementDirection | null {
  const llmDirection = llmMovementDirection(entry.item.movementDirection);
  if (entry.locationSource === ClaimLocationSource.REPLY) {
    return llmDirection;
  }
  return resolveClaimMovementDirection({
    text: state.normalization.text,
    targetMention: entry.mention,
    mentions: state.extraction.locationMentions,
    threatMentions: state.extraction.threatMentions,
    directionTargetMentions,
    llmDirection,
    targetHit: entry.hit,
  });
}

function llmMovementDirection(
  value: MovementDirection | null | undefined,
): MovementDirection | null {
  return isMovementDirection(value) ? value : null;
}

function clip(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= CLAIM_EVIDENCE_MAX_CHARS) {
    return trimmed;
  }
  return trimmed.slice(0, CLAIM_EVIDENCE_MAX_CHARS);
}
