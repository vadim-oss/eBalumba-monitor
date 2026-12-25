import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  RagQualityStatus,
  RagShadowGateDecision,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { Region } from '../geo/entities/region.entity';
import type { IndexedLocationPhrase } from '../geo/location-alias-index';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { LocationMentionOccurrence } from '../processing/claims/location-mentions';
import { lookupMentionsFromSnapshot } from '../processing/testing/lookup-mentions-from-snapshot';
import { normalizeMessageText } from '../processing/nodes/normalize-message.node';
import { ProcessingState } from '../processing/state/processing-state';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import { administrativeChain } from '../geo/administrative-chain';
import { parseHierarchicalPlaceholder } from './hierarchical-placeholders';
import {
  evaluateLocalResolution,
  type LocalResolutionQuery,
} from './local-resolution-core';
import { RagLocalResolutionService } from './rag-local-resolution.service';
import { ragGateConfigFrom } from './rag-gate-config';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import {
  DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_TOP_K,
  DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
  DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
} from './rag.constants';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  CURRENT_EXPECTED_VERSIONS,
  currentHitVersions,
} from './dataset/fixtures/integrity-rows';
import {
  CHARACTERIZATION_MESSAGES,
  CHARACTERIZATION_REGIONS,
  CHARACTERIZATION_COMMUNITY_OAKRIDGE,
  CHARACTERIZATION_COMMUNITY_REEDMOOR,
  CHARACTERIZATION_COMMUNITY_HEATHERTON,
  CHARACTERIZATION_COMMUNITY_THORNBURY,
  CHARACTERIZATION_COMMUNITY_ASHFORD,
  CHARACTERIZATION_COUNTRY_ARCADIA,
  CHARACTERIZATION_STATE_EASTMARCH,
  CHARACTERIZATION_STATE_ARCADIA_CITY,
  CHARACTERIZATION_STATE_LAKESHIRE,
  CHARACTERIZATION_STATE_HIGHMOOR,
  characterizationAliasSnapshot,
} from './dataset/fixtures/hierarchical-location-characterization-catalog';

/**
 * Characterization of hierarchical location placeholders in the Local RAG
 * query, with geo coverage: a proven parent is covered by a used descendant
 * under strict VERIFIED consensus.
 */

const GATE = ragGateConfigFrom({
  similarityThreshold: DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
  minVerifiedNeighbors: DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  minSkeletonAgreement: DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  topK: DEFAULT_RAG_TOP_K,
  ignoreSimilarityThreshold: DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
});

const QUERY_RAW_ID = 'raw-characterization';
const QUERY_SOURCE = 'tg:external:characterization';
const DONOR_SOURCE = 'tg:channel:characterization-donor';

const REGIONS = new Map(
  CHARACTERIZATION_REGIONS.map((region) => [region.id, region]),
);

function regionOf(id: string): Region {
  const region = REGIONS.get(id);
  if (!region) {
    throw new Error(`fixture region missing: ${id}`);
  }
  return region;
}

function hitOf(id: string, phrase: string): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: null,
    region: regionOf(id),
    community: null,
    state: null,
    // The proven chain the alias index attaches to every live hit.
    administrative: administrativeChain(id, REGIONS),
    normalizedPhrase: phrase,
    firstToken: phrase.split(' ')[0] ?? phrase,
  } as unknown as IndexedLocationPhrase;
}

/** A resolved mention of `fragment` (searched after `from`) in normalized text. */
function mention(
  text: string,
  fragment: string,
  regionId: string,
  from = 0,
): LocationMentionOccurrence {
  const start = text.indexOf(fragment, from);
  if (start < 0) {
    throw new Error(`fragment not found: ${fragment}`);
  }
  const hit = hitOf(regionId, fragment);
  return {
    start,
    end: start + fragment.length,
    text: fragment,
    normalizedPhrase: fragment,
    resolvedHit: hit,
    candidates: [hit],
    role: LocationMentionRole.TARGET,
  };
}

/** The live Local RAG query exactly as `queryFromState` builds it today. */
function liveQuery(
  normalizedText: string,
  mentions: LocationMentionOccurrence[],
  defaultRegionId: string | null = null,
): LocalResolutionQuery {
  const state = new ProcessingState({
    id: QUERY_RAW_ID,
    text: normalizedText,
    sourceId: 'source-characterization',
  } as RawMessage);
  state.normalization.text = normalizedText;
  state.extraction.locationMentions = mentions;
  state.message.defaultRegionId = defaultRegionId;
  state.normalization.sourceNamespace = QUERY_SOURCE;
  const service = new RagLocalResolutionService(
    null as never,
    new RagTextCanonicalizer(),
    null as never,
    null as never,
    null as never,
  );
  return service.queryFromState(state);
}

function currentText(query: LocalResolutionQuery): string {
  return (JSON.parse(query.contextRepresentation) as { current: string })
    .current;
}

function placeholderRegions(query: LocalResolutionQuery) {
  return Object.fromEntries(
    Object.entries(query.locationPlaceholders).map(([key, meta]) => [
      key,
      meta.unresolved ? { unresolved: true } : meta.regionId,
    ]),
  );
}

// ---- VERIFIED donors ------------------------------------------------------

interface DonorItem {
  placeholder: string | null;
  scope: ThreatScope;
  source?: ClaimLocationSource;
}

function claimFor(
  item: DonorItem,
  index: number,
  regionId: string | null,
  threatType: ThreatType,
): ResolvedClaim {
  return {
    index,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType,
    locationMention: {
      text: item.placeholder,
      start: null,
      end: null,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: item.scope === ThreatScope.STATE ? regionId : null,
      communityId: item.scope === ThreatScope.COMMUNITY ? regionId : null,
      settlementId: null,
    },
    evidenceText: 'donor evidence',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 'donor summary',
    movementDirection: null,
    locationSource: item.source ?? ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

/** A donor's own region behind a hierarchical key; state groups share a state. */
function donorRegionOf(id: string, key: string): string {
  const parsed = parseHierarchicalPlaceholder(key);
  return parsed?.kind === 'STATE'
    ? `donor-${id}-state-${parsed.stateGroup}`
    : `donor-${id}-${key}`;
}

/** Grammar metadata consistent with the key, as the canonicalizer writes it. */
function donorGeoMeta(id: string, key: string) {
  const parsed = parseHierarchicalPlaceholder(key);
  const country = `donor-${id}-country`;
  if (parsed?.kind === 'STATE') {
    return {
      regionType: RegionType.STATE,
      stateGroup: parsed.stateGroup,
      typeOrdinal: null,
      stateAncestorId: donorRegionOf(id, key),
      ancestors: [{ id: country, type: RegionType.COUNTRY }],
      ancestorIds: [country],
    };
  }
  if (parsed?.kind === 'IN_STATE') {
    const state = donorRegionOf(id, `STATE_${parsed.stateGroup}`);
    return {
      regionType: parsed.regionType,
      stateGroup: parsed.stateGroup,
      typeOrdinal: parsed.typeOrdinal,
      stateAncestorId: state,
      ancestors: [
        { id: country, type: RegionType.COUNTRY },
        { id: state, type: RegionType.STATE },
      ],
      ancestorIds: [country, state],
    };
  }
  throw new Error(`donor fixture key not supported: ${key}`);
}

/** Source emoji scope a donor carries; runtime matches it by EXACT_SIGNATURE. */
interface DonorEmojiScope {
  sourceNamespace: string | null;
  sourceEmojiSignature: string;
  sourceEmojiTokens: string[];
}

/** Donor scope identical to the query's: same channel, signature and tokens. */
function sameEmojiScope(query: LocalResolutionQuery): DonorEmojiScope {
  return {
    sourceNamespace: query.sourceNamespace ?? null,
    sourceEmojiSignature: query.sourceEmojiSignature ?? '',
    sourceEmojiTokens: [...(query.sourceEmojiTokens ?? [])],
  };
}

/**
 * Structurally valid VERIFIED donor whose representation has `placeholders`
 * (key → scope of the donor's own region) and whose skeleton uses `items`.
 * Without `emojiScope` it comes from another channel and carries no emoji.
 */
function donor(
  id: string,
  placeholders: Record<string, ThreatScope>,
  items: DonorItem[],
  threatType = ThreatType.STORM_WIND,
  score = 0.97,
  emojiScope?: DonorEmojiScope,
): VerifiedExperienceHit {
  const donorRegion = (key: string) => donorRegionOf(id, key);
  const mapping: LocationPlaceholderMapping = Object.fromEntries(
    Object.keys(placeholders).map((key) => [
      key,
      {
        regionId: donorRegion(key),
        provenance: ClaimLocationSource.CURRENT,
        ...donorGeoMeta(id, key),
      },
    ]),
  );
  const skeleton: ClaimSkeletonItem[] = items.map((item) => ({
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType,
    role: LocationMentionRole.TARGET,
    scopeType: item.scope,
    movementDirection: null,
    infoHorizon: null,
    locationSource: item.source ?? ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    locationPlaceholder: item.placeholder,
  }));
  return {
    experienceId: id,
    score,
    claimSkeleton: skeleton,
    locationPlaceholders: mapping,
    resolvedClaims: items.map((item, index) =>
      claimFor(
        item,
        index,
        item.placeholder
          ? donorRegion(item.placeholder)
          : `donor-${id}-default`,
        threatType,
      ),
    ),
    processingPath: 'DETERMINISTIC',
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    versions: currentHitVersions(),
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId: DONOR_SOURCE,
      qualityStatus: RagQualityStatus.VERIFIED,
      sourceNamespace: DONOR_SOURCE,
      ...(emojiScope ?? {}),
    },
  };
}

function donors(
  count: number,
  placeholders: Record<string, ThreatScope>,
  items: DonorItem[],
  threatType?: ThreatType,
  emojiScope?: DonorEmojiScope,
): VerifiedExperienceHit[] {
  return Array.from({ length: count }, (_, index) =>
    donor(
      `d${index + 1}`,
      placeholders,
      items,
      threatType,
      0.99 - index * 0.005,
      emojiScope,
    ),
  );
}

function evaluate(query: LocalResolutionQuery, hits: VerifiedExperienceHit[]) {
  return evaluateLocalResolution({
    query,
    hits,
    gate: GATE,
    expectedVersions: CURRENT_EXPECTED_VERSIONS,
  });
}

const C = ThreatScope.COMMUNITY;
const S = ThreatScope.STATE;

// ---- Real source messages ---------------------------------------------------

function realLookup(text: string) {
  const normalizedText = normalizeMessageText(text).normalizedText;
  const mentions = lookupMentionsFromSnapshot({
    snapshot: characterizationAliasSnapshot(),
    text,
    sourceId: 'source-characterization',
    defaultRegionId: null,
  });
  return { normalizedText, mentions };
}

function mentionSummary(mentions: LocationMentionOccurrence[]) {
  return mentions.map((item) => ({
    text: item.text,
    resolved: item.resolvedHit?.region.id ?? null,
    candidates: item.candidates.map((hit) => hit.region.id).sort(),
  }));
}

describe('characterization (hierarchical representation, geo coverage): real source messages', () => {
  it('fixture catalogue mirrors the real hierarchy: COUNTRY > STATE > COMMUNITY, Arcadia City not under Lakeshire', () => {
    expect(regionOf(CHARACTERIZATION_STATE_ARCADIA_CITY).parentId).toBe(
      CHARACTERIZATION_COUNTRY_ARCADIA,
    );
    expect(
      regionOf(CHARACTERIZATION_STATE_ARCADIA_CITY).threatCoverageParentId,
    ).toBe(CHARACTERIZATION_STATE_LAKESHIRE);
    expect(regionOf(CHARACTERIZATION_COMMUNITY_HEATHERTON).parentId).toBe(
      CHARACTERIZATION_STATE_HIGHMOOR,
    );
    expect(regionOf(CHARACTERIZATION_COMMUNITY_REEDMOOR).parentId).toBe(
      CHARACTERIZATION_STATE_LAKESHIRE,
    );
    expect(
      CHARACTERIZATION_REGIONS.filter(
        (region) =>
          region.type === RegionType.DISTRICT ||
          region.type === RegionType.SETTLEMENT,
      ),
    ).toEqual([]);
  });

  it('a) `Arcadia City:\\n⛈️ thunderstorms by Riverside`: "arcadia city" -> the city-state, "riverside" is not a place; ACCEPTED on the header', () => {
    const { normalizedText, mentions } = realLookup(
      CHARACTERIZATION_MESSAGES.arcadiaCityRiverside,
    );
    // Location tiers: the city-state outranks the Seabrook hamlet of the
    // same name.
    expect(mentionSummary(mentions)).toEqual([
      {
        text: 'arcadia city',
        resolved: CHARACTERIZATION_STATE_ARCADIA_CITY,
        candidates: [CHARACTERIZATION_STATE_ARCADIA_CITY],
      },
    ]);

    const query = liveQuery(normalizedText, mentions);
    // The source-scoped emoji is tokenized today (hash depends on the namespace).
    expect(currentText(query)).toMatch(
      /^STATE_1:\n\[SRC_EMOJI_[0-9a-f]{64}\] thunderstorms by riverside$/u,
    );
    expect(placeholderRegions(query)).toEqual({
      STATE_1: CHARACTERIZATION_STATE_ARCADIA_CITY,
    });
    expect(query.unresolvedMentionCount).toBe(0);
    expect(query.sourceEmojiScopeRequired).toBe(true);
    expect(query.sourceEmojiSignature).toMatch(/\S/);

    // Donors of the same channel and emoji signature, so only geography blocks.
    const result = evaluate(
      query,
      donors(
        5,
        { STATE_1: S },
        [{ placeholder: 'STATE_1', scope: S }],
        undefined,
        sameEmojiScope(query),
      ),
    );
    // The header donors carry the threat to the city-state.
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(result.claims.map((claim) => claim.location)).toEqual([
      expect.objectContaining({
        stateId: CHARACTERIZATION_STATE_ARCADIA_CITY,
        communityId: null,
      }),
    ]);
  });

  it('b) Eastmarch storm line: header STATE_1 covered by its used communities; Heatherton stays its own Highmoor group and its own claim', () => {
    const { normalizedText, mentions } = realLookup(
      CHARACTERIZATION_MESSAGES.eastmarchStormLine,
    );
    expect(
      mentionSummary(mentions).map((item) => [item.text, item.resolved]),
    ).toEqual([
      ['the marches', CHARACTERIZATION_STATE_EASTMARCH],
      ['heatherton', CHARACTERIZATION_COMMUNITY_HEATHERTON],
      ['ashford', CHARACTERIZATION_COMMUNITY_ASHFORD],
      ['oakridge', CHARACTERIZATION_COMMUNITY_OAKRIDGE],
      ['thornbury', CHARACTERIZATION_COMMUNITY_THORNBURY],
    ]);

    const query = liveQuery(normalizedText, mentions);
    expect(currentText(query)).toBe(
      'storm line across STATE_1:\n\nCOMMUNITY_2_1 hail and gusts to 90 km/h;\nCOMMUNITY_1_1 heavy rain and gusts.\nCOMMUNITY_1_2 heavy rain.\nCOMMUNITY_1_3 hail, flash flooding on low roads.',
    );
    // The source's geography error stays visible: Heatherton is another group.
    expect(placeholderRegions(query)).toEqual({
      STATE_1: CHARACTERIZATION_STATE_EASTMARCH,
      COMMUNITY_2_1: CHARACTERIZATION_COMMUNITY_HEATHERTON,
      COMMUNITY_1_1: CHARACTERIZATION_COMMUNITY_ASHFORD,
      COMMUNITY_1_2: CHARACTERIZATION_COMMUNITY_OAKRIDGE,
      COMMUNITY_1_3: CHARACTERIZATION_COMMUNITY_THORNBURY,
    });

    // The header alone is no threat target: donors claim the four places only.
    const places = [
      'COMMUNITY_2_1',
      'COMMUNITY_1_1',
      'COMMUNITY_1_2',
      'COMMUNITY_1_3',
    ];
    const result = evaluate(
      query,
      donors(
        5,
        { STATE_1: S, ...Object.fromEntries(places.map((key) => [key, C])) },
        places.map((placeholder) => ({ placeholder, scope: C })),
        ThreatType.FLOOD,
      ),
    );
    // The header alone creates no claim; the four places each get one.
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      CHARACTERIZATION_COMMUNITY_HEATHERTON,
      CHARACTERIZATION_COMMUNITY_ASHFORD,
      CHARACTERIZATION_COMMUNITY_OAKRIDGE,
      CHARACTERIZATION_COMMUNITY_THORNBURY,
    ]);
    expect(
      result.claims.some(
        (claim) =>
          claim.location.stateId === CHARACTERIZATION_STATE_EASTMARCH &&
          claim.location.communityId == null,
      ),
    ).toBe(false);
  });

  it('c) `The Lakes:\\n⛈️ storm cell moving in the direction of Brookhurst, then Arcadia City.`: "arcadia city" -> the city-state; REJECTED as UNUSED_LOC', () => {
    const { normalizedText, mentions } = realLookup(
      CHARACTERIZATION_MESSAGES.lakeshireWillowbank,
    );
    expect(mentionSummary(mentions)).toEqual([
      {
        text: 'the lakes',
        resolved: CHARACTERIZATION_STATE_LAKESHIRE,
        candidates: [CHARACTERIZATION_STATE_LAKESHIRE],
      },
      {
        text: 'brookhurst',
        resolved: CHARACTERIZATION_COMMUNITY_REEDMOOR,
        candidates: [CHARACTERIZATION_COMMUNITY_REEDMOOR],
      },
      // Location tiers: the city-state outranks the hamlet; the Lakeshire
      // header does not narrow out another state.
      {
        text: 'arcadia city',
        resolved: CHARACTERIZATION_STATE_ARCADIA_CITY,
        candidates: [CHARACTERIZATION_STATE_ARCADIA_CITY],
      },
    ]);

    const query = liveQuery(normalizedText, mentions);
    expect(currentText(query)).toMatch(
      /^STATE_1:\n\[SRC_EMOJI_[0-9a-f]{64}\] storm cell moving in the direction of COMMUNITY_1_1, then STATE_2\.$/u,
    );
    expect(placeholderRegions(query)).toEqual({
      STATE_1: CHARACTERIZATION_STATE_LAKESHIRE,
      COMMUNITY_1_1: CHARACTERIZATION_COMMUNITY_REEDMOOR,
      STATE_2: CHARACTERIZATION_STATE_ARCADIA_CITY,
    });
    expect(query.sourceEmojiScopeRequired).toBe(true);
    expect(query.sourceEmojiSignature).toMatch(/\S/);

    // Donors of the same channel and emoji signature, so only geography blocks.
    const result = evaluate(
      query,
      donors(
        5,
        { STATE_1: S, COMMUNITY_1_1: C },
        [{ placeholder: 'COMMUNITY_1_1', scope: C }],
        undefined,
        sameEmojiScope(query),
      ),
    );
    // "arcadia city" is resolved; the donors leave the city-state unused, so
    // the message goes to the LLM.
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toEqual(['UNUSED_LOC', 'CONFLICTING_ACTIONABLE']);
  });
});

// ---- Hierarchical representation with geo coverage -----------------------

describe('characterization (hierarchical representation, geo coverage)', () => {
  it('positive P1 `STATE:\\nthreat toward COMMUNITY`, consensus uses only the child: one child claim', () => {
    const text = 'the marches:\nhail threat toward ashford';
    const query = liveQuery(text, [
      mention(text, 'the marches', CHARACTERIZATION_STATE_EASTMARCH),
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
    ]);
    expect(currentText(query)).toBe(
      'STATE_1:\nhail threat toward COMMUNITY_1_1',
    );

    const result = evaluate(
      query,
      donors(5, { STATE_1: S, COMMUNITY_1_1: C }, [
        { placeholder: 'COMMUNITY_1_1', scope: C },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      CHARACTERIZATION_COMMUNITY_ASHFORD,
    ]);
  });

  it('positive P2 `COMMUNITY (STATE)`, consensus uses only the child: the same general coverage, no bracket parser', () => {
    const text = 'ashford (eastmarch state) hail threat';
    const query = liveQuery(text, [
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
      mention(text, 'eastmarch state', CHARACTERIZATION_STATE_EASTMARCH),
    ]);
    expect(currentText(query)).toBe('COMMUNITY_1_1 (STATE_1) hail threat');

    const result = evaluate(
      query,
      donors(5, { COMMUNITY_1_1: C, STATE_1: S }, [
        { placeholder: 'COMMUNITY_1_1', scope: C },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      CHARACTERIZATION_COMMUNITY_ASHFORD,
    ]);
  });

  it('negative N1: consensus uses parent and child: both claims', () => {
    const text = 'hail threat for the marches and ashford';
    const query = liveQuery(text, [
      mention(text, 'the marches', CHARACTERIZATION_STATE_EASTMARCH),
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
    ]);
    const result = evaluate(
      query,
      donors(5, { STATE_1: S, COMMUNITY_1_1: C }, [
        { placeholder: 'STATE_1', scope: S },
        { placeholder: 'COMMUNITY_1_1', scope: C },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.claims.map((claim) => claim.location)).toEqual([
      expect.objectContaining({ stateId: CHARACTERIZATION_STATE_EASTMARCH }),
      expect.objectContaining({
        communityId: CHARACTERIZATION_COMMUNITY_ASHFORD,
      }),
    ]);
  });

  it('negative N2: parent with children only in the catalogue (no mentioned descendant): UNUSED_LOC', () => {
    const text = 'the marches: hail threat';
    const query = liveQuery(
      text,
      [mention(text, 'the marches', CHARACTERIZATION_STATE_EASTMARCH)],
      CHARACTERIZATION_COMMUNITY_ASHFORD,
    );
    expect(currentText(query)).toBe('STATE_1: hail threat');
    const result = evaluate(
      query,
      donors(5, { STATE_1: S }, [
        { placeholder: null, scope: C, source: ClaimLocationSource.DEFAULT },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('negative N3 `STATE_1:\\nCOMMUNITY_2_1` (source geo error): Heatherton in its own group; UNUSED_LOC', () => {
    const text = 'the marches:\nheatherton hail threat';
    const query = liveQuery(text, [
      mention(text, 'the marches', CHARACTERIZATION_STATE_EASTMARCH),
      mention(text, 'heatherton', CHARACTERIZATION_COMMUNITY_HEATHERTON),
    ]);
    expect(currentText(query)).toBe('STATE_1:\nCOMMUNITY_2_1 hail threat');
    expect(placeholderRegions(query)).toEqual({
      STATE_1: CHARACTERIZATION_STATE_EASTMARCH,
      COMMUNITY_2_1: CHARACTERIZATION_COMMUNITY_HEATHERTON,
    });
    const result = evaluate(
      query,
      donors(5, { STATE_1: S, COMMUNITY_2_1: C }, [
        { placeholder: 'COMMUNITY_2_1', scope: C },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('negative N4: unused leaf: UNUSED_LOC', () => {
    const text = 'ashford, oakridge hail threat';
    const query = liveQuery(text, [
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
      mention(text, 'oakridge', CHARACTERIZATION_COMMUNITY_OAKRIDGE),
    ]);
    expect(currentText(query)).toBe('COMMUNITY_1_1, COMMUNITY_1_2 hail threat');
    const result = evaluate(
      query,
      donors(5, { COMMUNITY_1_1: C, COMMUNITY_1_2: C }, [
        { placeholder: 'COMMUNITY_1_1', scope: C },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('negative N5: route with an unused origin leaf: UNUSED_LOC', () => {
    const text = 'hail from ashford toward oakridge';
    const query = liveQuery(text, [
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
      mention(
        text,
        'oakridge',
        CHARACTERIZATION_COMMUNITY_OAKRIDGE,
        text.indexOf('toward'),
      ),
    ]);
    expect(currentText(query)).toBe(
      'hail from COMMUNITY_1_1 toward COMMUNITY_1_2',
    );
    const result = evaluate(
      query,
      donors(5, { COMMUNITY_1_1: C, COMMUNITY_1_2: C }, [
        { placeholder: 'COMMUNITY_1_2', scope: C },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('negative N6: neighbours disagree on the parent: rejected without claims', () => {
    const text = 'the marches:\nhail threat toward ashford';
    const query = liveQuery(text, [
      mention(text, 'the marches', CHARACTERIZATION_STATE_EASTMARCH),
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
    ]);
    const shape = { STATE_1: S, COMMUNITY_1_1: C };
    const childOnly = donors(3, shape, [
      { placeholder: 'COMMUNITY_1_1', scope: C },
    ]);
    const both = [
      { placeholder: 'STATE_1', scope: S },
      { placeholder: 'COMMUNITY_1_1', scope: C },
    ];
    const withParent = [
      donor('p1', shape, both, ThreatType.STORM_WIND, 0.975),
      donor('p2', shape, both, ThreatType.STORM_WIND, 0.974),
    ];
    const result = evaluate(query, [...childOnly, ...withParent]);
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toEqual(
      expect.arrayContaining(['SKELETON_DISAGREEMENT', 'CONFLICTING_SKELETON']),
    );
    expect(result.claims).toEqual([]);
  });

  it('N7: two state groups do not mix: each parent is covered only by its own used descendant', () => {
    const text = 'the marches: ashford. the moors: heatherton. hail threat';
    const query = liveQuery(text, [
      mention(text, 'the marches', CHARACTERIZATION_STATE_EASTMARCH),
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
      mention(text, 'the moors', CHARACTERIZATION_STATE_HIGHMOOR),
      mention(text, 'heatherton', CHARACTERIZATION_COMMUNITY_HEATHERTON),
    ]);
    expect(currentText(query)).toBe(
      'STATE_1: COMMUNITY_1_1. STATE_2: COMMUNITY_2_1. hail threat',
    );
    const result = evaluate(
      query,
      donors(
        5,
        { STATE_1: S, COMMUNITY_1_1: C, STATE_2: S, COMMUNITY_2_1: C },
        [
          { placeholder: 'COMMUNITY_1_1', scope: C },
          { placeholder: 'COMMUNITY_2_1', scope: C },
        ],
      ),
    );
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      CHARACTERIZATION_COMMUNITY_ASHFORD,
      CHARACTERIZATION_COMMUNITY_HEATHERTON,
    ]);

    // Only one group's child is used: the other parent stays uncovered.
    const partial = evaluate(
      query,
      donors(
        5,
        { STATE_1: S, COMMUNITY_1_1: C, STATE_2: S, COMMUNITY_2_1: C },
        [{ placeholder: 'COMMUNITY_1_1', scope: C }],
      ),
    );
    expect(partial.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(partial.reasons).toContain('UNUSED_LOC');
  });

  it('negative N8: no neighbours: INSUFFICIENT_VERIFIED_NEIGHBORS (LLM fallback)', () => {
    const text = 'the marches:\nhail threat toward ashford';
    const query = liveQuery(text, [
      mention(text, 'the marches', CHARACTERIZATION_STATE_EASTMARCH),
      mention(text, 'ashford', CHARACTERIZATION_COMMUNITY_ASHFORD),
    ]);
    const result = evaluate(query, []);
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
  });

  it('negative N9: Arcadia City and Lakeshire are two independent states: UNUSED_LOC', () => {
    const text = 'arcadia city and the lakes hail threat';
    const query = liveQuery(text, [
      mention(text, 'arcadia city', CHARACTERIZATION_STATE_ARCADIA_CITY),
      mention(text, 'the lakes', CHARACTERIZATION_STATE_LAKESHIRE),
    ]);
    expect(currentText(query)).toBe('STATE_1 and STATE_2 hail threat');
    const result = evaluate(
      query,
      donors(5, { STATE_1: S, STATE_2: S }, [
        { placeholder: 'STATE_1', scope: S },
      ]),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });
});
