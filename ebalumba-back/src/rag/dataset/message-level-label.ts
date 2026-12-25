import {
  MessageClass,
  MessageDecision,
  isMessageClass,
  isMessageDecision,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { messageClassFromClaims } from '../../processing/claims/message-triage';

export type MessageLevelLabelViolation =
  | 'MISSING_MESSAGE_DECISION'
  | 'UNRESOLVED_NOT_REVIEWABLE'
  | 'INVALID_NEGATIVE_LABEL'
  | 'ACTIONABLE_CLASS_CLAIMS_MISMATCH';

/** Classes a NON_ACTIONABLE message can carry after runtime reconciliation. */
const NEGATIVE_EXCLUDED_CLASSES = new Set<string>([
  MessageClass.THREAT,
  MessageClass.INFO,
  MessageClass.UNCERTAIN,
]);

/**
 * Whether `value` is a class a NON_ACTIONABLE message can carry: a known
 * class other than THREAT, INFO and UNCERTAIN.
 */
export function isNegativeMessageClass(value: unknown): value is MessageClass {
  return isMessageClass(value) && !NEGATIVE_EXCLUDED_CLASSES.has(value);
}

/**
 * Whether a labeled row may become a VERIFIED/GOLDEN example. The explicit
 * message-level label is required and must agree with the claims the way
 * runtime `reconcileUnderstanding` would keep them; nothing is inferred.
 */
export function messageLevelLabelViolation(
  row: Record<string, unknown>,
): MessageLevelLabelViolation | null {
  const decision = row.messageDecision;
  const messageClass = row.messageClass;
  const claims = Array.isArray(row.resolvedClaims)
    ? (row.resolvedClaims as ResolvedClaim[])
    : [];
  if (!isMessageDecision(decision) || !isMessageClass(messageClass)) {
    return 'MISSING_MESSAGE_DECISION';
  }
  if (decision === MessageDecision.UNRESOLVED) {
    return 'UNRESOLVED_NOT_REVIEWABLE';
  }
  if (decision === MessageDecision.NON_ACTIONABLE) {
    return claims.length === 0 && isNegativeMessageClass(messageClass)
      ? null
      : 'INVALID_NEGATIVE_LABEL';
  }
  if (
    claims.length === 0 ||
    (messageClass !== MessageClass.THREAT &&
      messageClass !== MessageClass.INFO) ||
    messageClassFromClaims(claims) !== messageClass
  ) {
    return 'ACTIONABLE_CLASS_CLAIMS_MISMATCH';
  }
  return null;
}

export class MessageLevelLabelError extends Error {
  override readonly name = 'MessageLevelLabelError';

  constructor(
    public readonly command: string,
    public readonly violations: Array<{
      id: string;
      reason: MessageLevelLabelViolation;
    }>,
  ) {
    const counts: Record<string, number> = {};
    for (const item of violations) {
      counts[item.reason] = (counts[item.reason] ?? 0) + 1;
    }
    super(
      `${command} refused: ${violations.length} VERIFIED/GOLDEN row(s) lack a valid explicit message-level label ${JSON.stringify(counts)}; first: ${violations
        .slice(0, 10)
        .map((item) => `${item.id}=${item.reason}`)
        .join(
          ', ',
        )}. Relabel them or take them out of the reviewed set; nothing was written.`,
    );
  }
}
