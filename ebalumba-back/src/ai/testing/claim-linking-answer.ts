import { SignalKind } from '../../common/enums';
import { ClaimLinkingResponseSchemaWithoutEvidence } from '../schemas/claim-linking.schema';

/**
 * What the invocation layer hands `ClaimLinker` for a scripted model
 * answer: `data` validated against the evidence-free response schema, with
 * the top-level fields a scenario leaves out filled in (decision and class
 * from the claims, no unknown mentions). An answer the schema rejects
 * throws, as the invocation layer would never deliver it.
 */
export function validatedClaimLinkingAnswer(
  data: Record<string, unknown>,
): unknown {
  const claims = Array.isArray(data.claims)
    ? (data.claims as Array<{ kind?: unknown }>)
    : [];
  const hasThreat = claims.some((item) => item.kind === SignalKind.THREAT);
  const fallbackClass = claims.length > 0 ? 'INFO' : 'UNCERTAIN';
  return ClaimLinkingResponseSchemaWithoutEvidence.parse({
    decision: claims.length > 0 ? 'ACTIONABLE' : 'UNRESOLVED',
    messageClass: hasThreat ? 'THREAT' : fallbackClass,
    decisionConfidence: claims.length > 0 ? 0.5 : 0,
    unknownMentions: [],
    ...data,
  });
}
