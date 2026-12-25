import {
  ClaimContextRelation,
  ClaimLocationSource,
  ClaimRejectionReason,
} from '../../common/enums';
import type { LinkedClaimItem } from '../../ai/schemas/claim-linking.schema';

const SECRET_KEYS = new Set([
  'thoughtSignature',
  'thought_signature',
  'apiKey',
  'api_key',
  'authorization',
  'cookie',
]);

export interface RejectedClaimSnapshot {
  index: number;
  claim: unknown;
  rejectionReason: ClaimRejectionReason;
  regionId: string | null;
  locationSource: ClaimLocationSource | null;
  contextRelation: ClaimContextRelation | null;
}

export function rejectedLinkedClaim(input: {
  index: number;
  item: LinkedClaimItem;
  reason: ClaimRejectionReason;
}): RejectedClaimSnapshot {
  return {
    index: input.index,
    claim: safeLinkedClaim(input.item),
    rejectionReason: input.reason,
    regionId: input.item.regionId ?? null,
    locationSource: input.item.locationSource ?? null,
    contextRelation: input.item.contextRelation ?? null,
  };
}

export function rejectedInvalidSchemaClaim(
  index: number,
  data: unknown,
): RejectedClaimSnapshot {
  return {
    index,
    claim: stripSecrets(data),
    rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
    regionId: null,
    locationSource: null,
    contextRelation: null,
  };
}

function safeLinkedClaim(item: LinkedClaimItem): unknown {
  return {
    kind: item.kind,
    action: item.action,
    threatType: item.threatType,
    locationMentionText: item.locationMentionText,
    regionId: item.regionId,
    evidenceText: item.evidenceText,
    relationConfidence: item.relationConfidence,
    reasoningSummary: item.reasoningSummary,
    unresolved: item.unresolved,
    locationRole: item.locationRole,
    movementDirection: item.movementDirection ?? null,
    locationSource: item.locationSource,
    contextRelation: item.contextRelation,
    replyDepth: item.replyDepth ?? null,
    contextRawMessageId: item.contextRawMessageId ?? null,
  };
}

export function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => stripSecrets(entry));
  }
  if (value == null || typeof value !== 'object') {
    return value;
  }
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SECRET_KEYS.has(key)) {
      continue;
    }
    result[key] = stripSecrets(entry);
  }
  return result;
}
