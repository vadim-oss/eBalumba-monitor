import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { SignalKind } from '../common/enums';
import { absoluteForecastFromMinutes } from '../processing/claims/forecast-from-minutes';
import type { ProcessingState } from '../processing/state/processing-state';

function idList(id: string | null | undefined): string[] {
  return id ? [id] : [];
}

function locationIdLists(claim: ResolvedClaim, districtId: string | null) {
  return {
    countryIds: idList(claim.location.countryId),
    stateIds: idList(claim.location.stateId),
    communityIds: idList(claim.location.communityId),
    settlementIds: idList(claim.location.settlementId),
    districtIds: idList(districtId),
  };
}

/** INFO claims carry a horizon and an absolute forecast window; others do not. */
function infoFields(state: ProcessingState, claim: ResolvedClaim) {
  if (claim.kind !== SignalKind.INFO) {
    return { infoHorizon: null, forecastFrom: null, forecastTo: null };
  }
  return {
    infoHorizon: claim.infoHorizon ?? null,
    ...absoluteForecastFromMinutes(
      state.message.raw.publishedAt,
      claim.earliestMinutes,
      claim.latestMinutes,
    ),
  };
}

function contextFields(claim: ResolvedClaim) {
  return {
    movementDirection: claim.movementDirection ?? null,
    locationSource: claim.locationSource ?? null,
    contextRelation: claim.contextRelation ?? null,
    contextRawMessageId: claim.contextRawMessageId ?? null,
    replyDepth: claim.replyDepth ?? null,
  };
}

/** Column values of the Signal row persisted for one resolved claim. */
export function buildSignalPayload(input: {
  state: ProcessingState;
  claim: ResolvedClaim;
  claimIndex: number;
  fingerprint: string;
  districtId: string | null;
}) {
  const { state, claim, fingerprint, districtId } = input;
  return {
    rawMessageId: state.message.raw.id,
    claimIndex: input.claimIndex,
    claimFingerprint: fingerprint,
    evidenceText: claim.evidenceText,
    relationConfidence: claim.relationConfidence,
    action: claim.action,
    kind: claim.kind,
    threatType: claim.threatType,
    ...locationIdLists(claim, districtId),
    sourceConfidence: state.message.sourceWeight,
    locationConfidence: claim.locationConfidence,
    threatConfidence: claim.threatConfidence,
    totalConfidence: claim.totalConfidence,
    resolutionMethod: state.decision.resolutionMethod,
    reasoningSummary: claim.reasoningSummary,
    locationResolution: state.location.resolution,
    ...contextFields(claim),
    ...infoFields(state, claim),
    mentionedModels: claim.mentionedModels ?? [],
    messageUnderstandingRunId: state.message.runId,
    retractedAt: null,
    retractionReason: null,
  };
}
