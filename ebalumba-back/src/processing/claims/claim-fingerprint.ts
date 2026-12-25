import { createHash } from 'crypto';
import { stableSerialize } from '../../common/logging/stable-serialize';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';

/**
 * Identity of the understood claim, including reply relation so START,
 * CONTINUATION, REROUTE, and ADDITIONAL_THREAT stay distinct.
 */
export function claimFingerprint(
  claim: Pick<
    ResolvedClaim,
    | 'kind'
    | 'action'
    | 'threatType'
    | 'location'
    | 'locationMention'
    | 'evidenceText'
    | 'contextRelation'
    | 'contextRawMessageId'
    | 'replyDepth'
  >,
): string {
  return createHash('sha256')
    .update(
      stableSerialize({
        kind: claim.kind,
        action: claim.action,
        threatType: claim.threatType,
        location: claim.location,
        mentionStart: claim.locationMention.start,
        mentionEnd: claim.locationMention.end,
        evidenceText: claim.evidenceText,
        contextRelation: claim.contextRelation ?? 'NONE',
        contextRawMessageId: claim.contextRawMessageId ?? null,
        replyDepth: claim.replyDepth ?? null,
      }),
    )
    .digest('hex');
}
