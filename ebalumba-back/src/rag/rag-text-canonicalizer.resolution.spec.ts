import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import {
  RagTextCanonicalizer,
  locationSpansFromExtractionSnapshot,
} from './rag-text-canonicalizer';
import { validateRagExperienceIntegrity } from './rag-experience-integrity';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import {
  inStateGeo,
  regionGeoRecord,
} from './dataset/fixtures/placeholder-geo';

/**
 * A resolved region may keep its candidate group for diagnostics. The
 * placeholder name itself tells resolved (hierarchical, from the persisted
 * geo) from unresolved (`UNRESOLVED_<k>`).
 */
const A = 'r-a';
const B = 'r-b';
const C = 'r-c';
/** Persisted geo of every candidate region (all in one state). */
const REGION_GEO = {
  ...regionGeoRecord(A, inStateGeo('state-highmoor')),
  ...regionGeoRecord(B, inStateGeo('state-highmoor')),
  ...regionGeoRecord(C, inStateGeo('state-highmoor')),
};
const TEXT = 'wildfire at millbrook and millbrook';
const first = { start: 12, end: 21, text: 'millbrook' };
const second = { start: 26, end: 35, text: 'millbrook' };

function context(mentions: unknown[], claims: ResolvedClaim[] = []) {
  return new RagTextCanonicalizer().canonicalizeContext({
    currentText: TEXT,
    currentMentions: locationSpansFromExtractionSnapshot({
      locationMentions: mentions.map((mention) => ({
        regionGeo: REGION_GEO,
        ...(mention as Record<string, unknown>),
      })),
    }),
    currentRawMessageId: 'raw-1',
    claims,
  });
}

function wildfireAt(regionId: string): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    locationMention: { ...first, role: LocationMentionRole.TARGET },
    location: {
      countryId: null,
      stateId: null,
      communityId: regionId,
      settlementId: null,
    },
    evidenceText: TEXT,
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 't',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

describe('canonicalizer: resolved region with candidate history', () => {
  it('pins the embedding input of the supported shapes', () => {
    // Resolved single candidate, unresolved group, shared region.
    expect(
      context([{ ...first, regionId: A, regionIds: [A] }])
        .contextRepresentation,
    ).toBe(
      '{"current":"wildfire at COMMUNITY_1_1 and millbrook","replies":[]}',
    );
    expect(
      context([
        { ...first, regionId: null, regionIds: [A, B] },
        { ...second, regionId: null, regionIds: [A, B] },
      ]).contextRepresentation,
    ).toBe(
      '{"current":"wildfire at UNRESOLVED_1 and UNRESOLVED_2","replies":[]}',
    );
    expect(
      context([
        { ...first, regionId: A, regionIds: [A] },
        { ...second, regionId: A, regionIds: [A] },
      ]).contextRepresentation,
    ).toBe(
      '{"current":"wildfire at COMMUNITY_1_1 and COMMUNITY_1_1","replies":[]}',
    );
  });

  it('a resolved region without persisted geo is unplaceable: UNRESOLVED, never guessed', () => {
    const [span] = locationSpansFromExtractionSnapshot({
      locationMentions: [{ ...first, regionId: A, regionIds: [A] }],
    });
    const result = new RagTextCanonicalizer().canonicalizeContext({
      currentText: TEXT,
      currentMentions: span ? [span] : [],
    });

    expect(span).toMatchObject({ regionId: A, geo: null });
    expect(result.locationPlaceholders.UNRESOLVED_1).toMatchObject({
      regionId: A,
      unresolved: true,
    });
  });

  it('a POST_LOCAL_RAG selection resolves the placeholder: mapping, skeleton and name follow', () => {
    const before = context(
      [{ ...first, regionId: null, regionIds: [A, B] }],
      [wildfireAt(A)],
    );
    const after = context(
      [
        {
          ...first,
          regionId: A,
          regionIds: [A, B],
          resolutionStage: 'POST_LOCAL_RAG',
        },
      ],
      [wildfireAt(A)],
    );

    expect(before.currentCanonicalText).toBe(
      'wildfire at UNRESOLVED_1 and millbrook',
    );
    expect(after.currentCanonicalText).toBe(
      'wildfire at COMMUNITY_1_1 and millbrook',
    );
    expect(before.locationPlaceholders.UNRESOLVED_1).toMatchObject({
      regionId: null,
      unresolved: true,
    });
    expect(before.claimSkeleton[0]?.locationPlaceholder).toBeNull();
    expect(after.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: A,
    });
    expect(
      after.locationPlaceholders.COMMUNITY_1_1?.unresolved,
    ).toBeUndefined();
    expect(after.claimSkeleton[0]?.locationPlaceholder).toBe('COMMUNITY_1_1');
    expect(
      validateRagExperienceIntegrity(
        {
          resolvedClaims: [wildfireAt(A)],
          claimSkeleton: after.claimSkeleton,
          locationPlaceholders: after.locationPlaceholders,
          messageDecision: 'ACTIONABLE',
          messageClass: 'THREAT',
        },
        { mode: 'STRUCTURAL_ONLY' },
      ).fatalReasons,
    ).toEqual([]);
  });

  it.each([
    ['outside a multi-candidate group', [A, B]],
    ['different from its single candidate', [B]],
  ])(
    'keeps an explicit region %s unresolved (UNRESOLVED name)',
    (_, regionIds) => {
      const conflicting = context([{ ...first, regionId: C, regionIds }]);

      expect(conflicting.locationPlaceholders.UNRESOLVED_1).toMatchObject({
        regionId: C,
        unresolved: true,
      });
      expect(conflicting.contextRepresentation).toBe(
        context([{ ...first, regionId: null, regionIds: [A, B] }])
          .contextRepresentation,
      );
    },
  );

  it('keeps an explicitly unresolved flag', () => {
    const [span] = locationSpansFromExtractionSnapshot({
      locationMentions: [
        { ...first, regionId: A, regionIds: [A], unresolved: true },
      ],
    });

    expect(span).toMatchObject({ regionId: A, unresolved: true });
  });
});
