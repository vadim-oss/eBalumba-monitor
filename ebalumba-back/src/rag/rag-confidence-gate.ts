export const UNRESOLVED_FRAGMENTS = 'UNRESOLVED_FRAGMENTS';
export const ACTIONABLE_TARGET_MISSING = 'ACTIONABLE_TARGET_MISSING';

/**
 * Unresolved geography blocks both Local RAG branches: a message whose places
 * are ambiguous is neither resolved nor auto-ignored.
 */
export function unresolvedLocationBlockers(input: {
  unresolvedMentionCount: number;
  unresolvedPlaceholders?: boolean;
}): string[] {
  return input.unresolvedMentionCount > 0 || input.unresolvedPlaceholders
    ? [UNRESOLVED_FRAGMENTS]
    : [];
}

/**
 * The actionable branch needs somewhere to put a claim: a current or reply
 * location placeholder, or the source default region. A message without any
 * is out of scope for actionable resolution only; the non-actionable branch
 * still evaluates it.
 */
export function actionableTargetMissing(input: {
  locationPlaceholders: Record<string, unknown>;
  defaultRegionId: string | null;
}): boolean {
  return (
    Object.keys(input.locationPlaceholders).length === 0 &&
    !input.defaultRegionId
  );
}

export function mappingHasUnresolvedPlaceholder(
  mapping: Record<string, { regionId?: string | null; unresolved?: boolean }>,
): boolean {
  return Object.values(mapping).some(
    (item) => item.unresolved || !item.regionId,
  );
}
