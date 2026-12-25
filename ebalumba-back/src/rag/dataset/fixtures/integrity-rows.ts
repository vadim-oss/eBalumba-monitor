import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../../../common/enums';
import {
  currentRagCompatibility,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_CONTEXT_REPRESENTATION_VERSION,
} from '../../rag.constants';

/**
 * Test-only experience representations for integrity gates, all built from
 * one WILDFIRE START claim on COMMUNITY_1_1: the structurally valid shape,
 * the same with an unused UNRESOLVED_1 placeholder (a warning), and the
 * "target placeholder missing" shape (the claim's region is picked, but the
 * placeholder mapping has only UNRESOLVED_1 and the skeleton's placeholder
 * is null).
 */
export const INTEGRITY_FIXTURE_REGION = 'community-integrity-a';
export const INTEGRITY_FIXTURE_STATE = 'state-integrity';
export const INTEGRITY_FIXTURE_COUNTRY = 'country-integrity';

/** Hierarchical metadata of a community in state group 1 (schema 3). */
export function communityPlaceholderMeta(typeOrdinal = 1) {
  return {
    regionType: RegionType.COMMUNITY,
    stateGroup: 1,
    typeOrdinal,
    stateAncestorId: INTEGRITY_FIXTURE_STATE,
    ancestors: [
      { id: INTEGRITY_FIXTURE_COUNTRY, type: RegionType.COUNTRY },
      { id: INTEGRITY_FIXTURE_STATE, type: RegionType.STATE },
    ],
    ancestorIds: [INTEGRITY_FIXTURE_COUNTRY, INTEGRITY_FIXTURE_STATE],
  };
}

/** Versions of a retrievable experience under the default embedding config. */
export const CURRENT_EXPECTED_VERSIONS = currentRagCompatibility({
  embeddingModel: DEFAULT_EMBEDDING_MODEL,
  embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
});

/** Version metadata a retrieved neighbour carries (see VerifiedExperienceHit.versions). */
export function currentHitVersions() {
  return {
    embeddingModel: CURRENT_EXPECTED_VERSIONS.embeddingModel,
    embeddingDimensions: CURRENT_EXPECTED_VERSIONS.embeddingDimensions,
    embeddingVersion: CURRENT_EXPECTED_VERSIONS.embeddingVersion,
    canonicalizerVersion: CURRENT_EXPECTED_VERSIONS.canonicalizerVersion,
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
    skeletonVersion: CURRENT_EXPECTED_VERSIONS.skeletonVersion,
    schemaVersion: CURRENT_EXPECTED_VERSIONS.schemaVersion,
  };
}
const OTHER_REGION = 'community-integrity-b';

/** The one claim every representation here carries: WILDFIRE START on COMMUNITY_1_1. */
function wildfireStartClaim() {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    locationMention: {
      text: 'COMMUNITY_1_1',
      start: 0,
      end: 5,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: null,
      communityId: INTEGRITY_FIXTURE_REGION,
      settlementId: null,
    },
    evidenceText: 'e',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 's',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

/** The skeleton of that claim, pointing at the given placeholder. */
function wildfireStartSkeleton(locationPlaceholder: string | null) {
  return [
    {
      kind: SignalKind.THREAT,
      action: ThreatAction.START,
      threatType: ThreatType.WILDFIRE,
      role: LocationMentionRole.TARGET,
      scopeType: ThreatScope.COMMUNITY,
      movementDirection: null,
      infoHorizon: null,
      locationSource: ClaimLocationSource.CURRENT,
      contextRelation: ClaimContextRelation.NONE,
      locationPlaceholder,
      contextRawMessageId: null,
      replyDepth: null,
    },
  ];
}

export function validIntegrityRepresentation() {
  return {
    resolvedClaims: [wildfireStartClaim()],
    claimSkeleton: wildfireStartSkeleton('COMMUNITY_1_1'),
    locationPlaceholders: {
      COMMUNITY_1_1: {
        regionId: INTEGRITY_FIXTURE_REGION,
        provenance: ClaimLocationSource.CURRENT,
        ...communityPlaceholderMeta(),
      },
    },
  };
}

/** Valid, plus an unused UNRESOLVED_1: promotable with a warning. */
export function warningIntegrityRepresentation() {
  const valid = validIntegrityRepresentation();
  return {
    ...valid,
    locationPlaceholders: {
      ...valid.locationPlaceholders,
      UNRESOLVED_1: {
        regionId: null,
        unresolved: true,
        provenance: ClaimLocationSource.CURRENT,
      },
    },
  };
}

/**
 * The target placeholder is missing: the claim resolved its region, but the
 * mapping holds only an unresolved candidate group and the skeleton points
 * at no placeholder. Fatal for retrieval.
 */
export function corruptedIntegrityRepresentation() {
  return {
    resolvedClaims: [wildfireStartClaim()],
    claimSkeleton: wildfireStartSkeleton(null),
    locationPlaceholders: {
      UNRESOLVED_1: {
        regionId: null,
        unresolved: true,
        provenance: ClaimLocationSource.CURRENT,
        candidateGroup: [
          { regionId: INTEGRITY_FIXTURE_REGION, regionType: 'COMMUNITY' },
          { regionId: OTHER_REGION, regionType: 'COMMUNITY' },
        ],
      },
    },
  };
}
