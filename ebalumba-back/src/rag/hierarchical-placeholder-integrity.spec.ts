import { ClaimLocationSource, RegionType } from '../common/enums';
import type { LocationPlaceholderMapping } from './claim-skeleton';
import { checkHierarchicalPlaceholders } from './hierarchical-placeholder-integrity';
import {
  RAG_INTEGRITY_VALIDATOR_VERSION,
  validateRagExperienceIntegrity,
} from './rag-experience-integrity';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import {
  currentHitVersions,
  validIntegrityRepresentation,
} from './dataset/fixtures/integrity-rows';
import {
  TEST_GEO_COUNTRY,
  geoOf,
  inStateGeo,
  stateGeo,
} from './dataset/fixtures/placeholder-geo';

const COUNTRY = TEST_GEO_COUNTRY;

function codes(mapping: LocationPlaceholderMapping) {
  return checkHierarchicalPlaceholders(mapping).map((item) => [
    item.code,
    item.placeholder,
    ...(item.field ? [item.field] : []),
  ]);
}

/** A grammar-valid mapping produced by the real canonicalizer. */
function canonicalMapping(): LocationPlaceholderMapping {
  const text = 'Southport: Bayside, Sandmere. Northgate. Arcadia. Coldwater';
  const at = (fragment: string) => text.indexOf(fragment);
  const end = (fragment: string) => at(fragment) + fragment.length;
  return new RagTextCanonicalizer().canonicalizeContext({
    currentText: text,
    currentMentions: [
      {
        start: at('Southport'),
        end: end('Southport'),
        text: 'Southport',
        regionId: 's-southport',
        geo: stateGeo('s-southport'),
      },
      {
        start: at('Bayside'),
        end: end('Bayside'),
        text: 'Bayside',
        regionId: 'c-bayside',
        geo: inStateGeo('s-southport'),
      },
      {
        start: at('Sandmere'),
        end: end('Sandmere'),
        text: 'Sandmere',
        regionId: 'c-sandmere',
        geo: inStateGeo('s-southport'),
      },
      {
        start: at('Northgate'),
        end: end('Northgate'),
        text: 'Northgate',
        regionId: 'c-northgate',
        geo: inStateGeo('s-northfield'),
      },
      {
        start: at('Arcadia'),
        end: end('Arcadia'),
        text: 'Arcadia',
        regionId: COUNTRY,
        geo: geoOf(COUNTRY, RegionType.COUNTRY, []),
      },
      {
        start: at('Coldwater'),
        end: end('Coldwater'),
        text: 'Coldwater',
        regionId: null,
        unresolved: true,
      },
    ],
  }).locationPlaceholders;
}

describe('checkHierarchicalPlaceholders', () => {
  it('accepts every placeholder the canonicalizer writes', () => {
    const mapping = canonicalMapping();

    expect(Object.keys(mapping).sort()).toEqual(
      [
        'COMMUNITY_1_1',
        'COMMUNITY_1_2',
        'COMMUNITY_2_1',
        'COUNTRY_1',
        'STATE_1',
        'UNRESOLVED_1',
      ].sort(),
    );
    expect(mapping.COMMUNITY_1_2?.ancestors).toEqual([
      { id: COUNTRY, type: RegionType.COUNTRY },
      { id: 's-southport', type: RegionType.STATE },
    ]);
    expect(codes(mapping)).toEqual([]);
  });

  it('rejects flat LOC_n and any other name', () => {
    const mapping = canonicalMapping();

    expect(
      codes({
        LOC_1: mapping.COMMUNITY_1_1,
        BLOCK_1: mapping.STATE_1,
      }),
    ).toEqual([
      ['PLACEHOLDER_NAME_INVALID', 'LOC_1'],
      ['PLACEHOLDER_NAME_INVALID', 'BLOCK_1'],
    ]);
  });

  it('name vs metadata: type, group and ordinal must match the name', () => {
    const { COMMUNITY_1_2: sandmere } = canonicalMapping();

    expect(
      codes({
        COMMUNITY_1_2: { ...sandmere, regionType: RegionType.SETTLEMENT },
      }),
    ).toEqual([['PLACEHOLDER_GEO_MISMATCH', 'COMMUNITY_1_2', 'regionType']]);
    expect(codes({ COMMUNITY_1_2: { ...sandmere, stateGroup: 2 } })).toEqual([
      ['PLACEHOLDER_GEO_MISMATCH', 'COMMUNITY_1_2', 'stateGroup'],
    ]);
    expect(codes({ COMMUNITY_1_2: { ...sandmere, typeOrdinal: 1 } })).toEqual([
      ['PLACEHOLDER_GEO_MISMATCH', 'COMMUNITY_1_2', 'typeOrdinal'],
    ]);
    expect(
      codes({ COMMUNITY_1_2: { ...sandmere, stateAncestorId: null } }),
    ).toEqual([
      ['PLACEHOLDER_GEO_MISMATCH', 'COMMUNITY_1_2', 'stateAncestorId'],
    ]);
  });

  it('STATE: stateAncestorId must be the region itself (typed ancestry)', () => {
    const { STATE_1: state } = canonicalMapping();

    expect(codes({ STATE_1: { ...state, stateAncestorId: 'other' } })).toEqual([
      ['PLACEHOLDER_ANCESTRY_INVALID', 'STATE_1', 'stateAncestorId'],
    ]);
  });

  it('regression: ancestorIds that disagree with the typed ancestry', () => {
    const { COMMUNITY_1_2: sandmere } = canonicalMapping();

    expect(
      codes({ COMMUNITY_1_2: { ...sandmere, ancestorIds: [COUNTRY] } }),
    ).toEqual([
      ['PLACEHOLDER_ANCESTRY_INVALID', 'COMMUNITY_1_2', 'ancestorIds'],
    ]);
    expect(
      codes({
        COMMUNITY_1_2: {
          ...sandmere,
          ancestorIds: [...(sandmere.ancestorIds ?? [])].reverse(),
        },
      }),
    ).toEqual([
      ['PLACEHOLDER_ANCESTRY_INVALID', 'COMMUNITY_1_2', 'ancestorIds'],
    ]);
    const { ancestors: _dropped, ...withoutTyped } = sandmere;
    expect(codes({ COMMUNITY_1_2: withoutTyped })).toEqual([
      ['PLACEHOLDER_ANCESTRY_INVALID', 'COMMUNITY_1_2', 'ancestors'],
    ]);
  });

  it('regression: descendant state ancestor must be the STATE of its typed ancestry', () => {
    const { COMMUNITY_1_2: sandmere } = canonicalMapping();

    expect(
      codes({
        COMMUNITY_1_2: { ...sandmere, stateAncestorId: 's-northfield' },
      }),
    ).toEqual([
      ['PLACEHOLDER_ANCESTRY_INVALID', 'COMMUNITY_1_2', 'stateAncestorId'],
    ]);
  });

  it('regression: wrong type order in the typed ancestry', () => {
    const { COMMUNITY_1_2: sandmere } = canonicalMapping();
    const swapped = [
      { id: 's-southport', type: RegionType.STATE },
      { id: COUNTRY, type: RegionType.COUNTRY },
    ];
    const levelBelow = [
      { id: COUNTRY, type: RegionType.COUNTRY },
      { id: 's-southport', type: RegionType.STATE },
      { id: 'settlement-above', type: RegionType.SETTLEMENT },
    ];

    for (const ancestors of [swapped, levelBelow]) {
      expect(
        codes({
          COMMUNITY_1_2: {
            ...sandmere,
            ancestors,
            ancestorIds: ancestors.map((item) => item.id),
          },
        }),
      ).toEqual([
        ['PLACEHOLDER_ANCESTRY_INVALID', 'COMMUNITY_1_2', 'typeOrder'],
      ]);
    }
  });

  it('regression: two STATEs in one chain', () => {
    const { COMMUNITY_1_2: sandmere } = canonicalMapping();
    const ancestors = [
      { id: COUNTRY, type: RegionType.COUNTRY },
      { id: 's-outer', type: RegionType.STATE },
      { id: 's-southport', type: RegionType.STATE },
    ];

    expect(
      codes({
        COMMUNITY_1_2: {
          ...sandmere,
          ancestors,
          ancestorIds: ancestors.map((item) => item.id),
        },
      }),
    ).toEqual([
      ['PLACEHOLDER_ANCESTRY_INVALID', 'COMMUNITY_1_2', 'multipleStates'],
    ]);
  });

  it('regression: UNGROUPED with a hidden STATE ancestor is invalid', () => {
    const hidden = [
      { id: COUNTRY, type: RegionType.COUNTRY },
      { id: 's-southport', type: RegionType.STATE },
    ];

    expect(
      codes({
        UNGROUPED_1: {
          regionId: 'c-ungrouped',
          regionType: RegionType.COMMUNITY,
          stateGroup: null,
          typeOrdinal: 1,
          stateAncestorId: null,
          ancestors: hidden,
          ancestorIds: hidden.map((item) => item.id),
        },
      }),
    ).toEqual([['PLACEHOLDER_ANCESTRY_INVALID', 'UNGROUPED_1', 'hiddenState']]);
    expect(
      codes({
        UNGROUPED_1: {
          regionId: 'c-ungrouped',
          regionType: RegionType.COMMUNITY,
          stateGroup: null,
          typeOrdinal: 1,
          stateAncestorId: null,
          ancestors: [{ id: COUNTRY, type: RegionType.COUNTRY }],
          ancestorIds: [COUNTRY],
        },
      }),
    ).toEqual([]);
  });

  it('COUNTRY and UNGROUPED carry no state; UNRESOLVED must be unresolved', () => {
    const { COUNTRY_1: country } = canonicalMapping();

    expect(codes({ COUNTRY_1: { ...country, stateGroup: 1 } })).toEqual([
      ['PLACEHOLDER_GEO_MISMATCH', 'COUNTRY_1', 'stateGroup'],
    ]);
    expect(
      codes({
        COUNTRY_1: {
          ...country,
          ancestors: [{ id: 'other-country', type: RegionType.COUNTRY }],
          ancestorIds: ['other-country'],
        },
      }),
    ).toEqual([['PLACEHOLDER_ANCESTRY_INVALID', 'COUNTRY_1', 'ancestors']]);
    expect(codes({ UNRESOLVED_1: { regionId: 'c-x' } })).toEqual([
      ['PLACEHOLDER_GEO_MISMATCH', 'UNRESOLVED_1', 'unresolved'],
    ]);
    expect(
      codes({
        COMMUNITY_1_1: {
          ...canonicalMapping().COMMUNITY_1_1,
          unresolved: true,
        },
      }),
    ).toEqual([['PLACEHOLDER_GEO_MISMATCH', 'COMMUNITY_1_1', 'unresolved']]);
  });

  it('one state per group and one group per state', () => {
    const mapping = canonicalMapping();
    const northgate = inStateGeo('s-northfield');
    const portAldin = inStateGeo('s-southport');

    expect(
      codes({
        STATE_1: mapping.STATE_1,
        COMMUNITY_1_1: {
          ...mapping.COMMUNITY_1_1,
          stateAncestorId: 's-northfield',
          ancestors: [...northgate.ancestors],
          ancestorIds: [...northgate.ancestorIds],
        },
      }),
    ).toEqual([['STATE_GROUP_CONFLICT', 'COMMUNITY_1_1']]);
    expect(
      codes({
        COMMUNITY_1_1: mapping.COMMUNITY_1_1,
        COMMUNITY_2_1: {
          ...mapping.COMMUNITY_2_1,
          stateAncestorId: 's-southport',
          ancestors: [...portAldin.ancestors],
          ancestorIds: [...portAldin.ancestorIds],
        },
      }),
    ).toEqual([['STATE_GROUP_CONFLICT', 'COMMUNITY_2_1']]);
  });
});

describe('validateRagExperienceIntegrity: hierarchical grammar gate', () => {
  it('pins the validator version at 2', () => {
    expect(RAG_INTEGRITY_VALIDATOR_VERSION).toBe('2');
  });

  it('a row with flat LOC_n names is fatal whatever schema version it declares', () => {
    const valid = validIntegrityRepresentation();
    const flatNamed = {
      resolvedClaims: valid.resolvedClaims,
      claimSkeleton: valid.claimSkeleton.map((item) => ({
        ...item,
        locationPlaceholder: 'LOC_1',
      })),
      locationPlaceholders: {
        LOC_1: {
          regionId: valid.locationPlaceholders.COMMUNITY_1_1.regionId,
          provenance: ClaimLocationSource.CURRENT,
        },
      },
    };

    for (const versions of [
      undefined,
      currentHitVersions(),
      { ...currentHitVersions(), schemaVersion: '2' },
    ]) {
      expect(
        validateRagExperienceIntegrity(
          { ...flatNamed, versions },
          { mode: 'STRUCTURAL_ONLY' },
        ).fatalReasons,
      ).toEqual(['PLACEHOLDER_NAME_INVALID']);
    }
    expect(
      validateRagExperienceIntegrity(
        { ...valid, versions: currentHitVersions() },
        { mode: 'STRUCTURAL_ONLY' },
      ).fatalReasons,
    ).toEqual([]);
  });
});
