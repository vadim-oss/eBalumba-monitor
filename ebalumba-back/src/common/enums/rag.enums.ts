export enum RagQualityStatus {
  CANDIDATE = 'CANDIDATE',
  VERIFIED = 'VERIFIED',
  REJECTED = 'REJECTED',
}

export enum RagShadowGateDecision {
  ACCEPTED_ACTIONABLE = 'ACCEPTED_ACTIONABLE',
  ACCEPTED_NON_ACTIONABLE = 'ACCEPTED_NON_ACTIONABLE',
  REJECTED = 'REJECTED',
  UNAVAILABLE = 'UNAVAILABLE',
}

export enum RagMismatchReason {
  CLAIM_COUNT = 'CLAIM_COUNT',
  KIND = 'KIND',
  ACTION = 'ACTION',
  THREAT_TYPE = 'THREAT_TYPE',
  LOCATION = 'LOCATION',
  LOCATION_ROLE = 'LOCATION_ROLE',
  LOCATION_SOURCE = 'LOCATION_SOURCE',
  CONTEXT_RELATION = 'CONTEXT_RELATION',
  DIRECTION = 'DIRECTION',
  INFO_HORIZON = 'INFO_HORIZON',
  FORECAST = 'FORECAST',
  OTHER_SCHEMA = 'OTHER_SCHEMA',
}

export enum RagDatasetQuality {
  BRONZE = 'BRONZE',
  SILVER = 'SILVER',
  VERIFIED = 'VERIFIED',
  GOLDEN_HOLDOUT = 'GOLDEN_HOLDOUT',
}

export function isRagAcceptedActionable(
  decision: RagShadowGateDecision | null | undefined,
): boolean {
  return decision === RagShadowGateDecision.ACCEPTED_ACTIONABLE;
}

export function isRagAcceptedFinal(
  decision: RagShadowGateDecision | null | undefined,
): boolean {
  return (
    isRagAcceptedActionable(decision) ||
    decision === RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE
  );
}
