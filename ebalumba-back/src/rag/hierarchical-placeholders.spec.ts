import { RegionType } from '../common/enums';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { lookupMentionsFromSnapshot } from '../processing/testing/lookup-mentions-from-snapshot';
import { extractionSnapshot } from '../processing/message-understanding.service';
import { normalizeMessageText } from '../processing/nodes/normalize-message.node';
import { ProcessingState } from '../processing/state/processing-state';
import {
  isLocationPlaceholderLabel,
  nextHierarchicalPlaceholder,
  parseHierarchicalPlaceholder,
  type PlaceholderGeo,
} from './hierarchical-placeholders';
import {
  RagTextCanonicalizer,
  locationSpansFromExtractionSnapshot,
  type CanonicalLocationSpan,
} from './rag-text-canonicalizer';
import {
  CHARACTERIZATION_COMMUNITY_HEATHERTON,
  CHARACTERIZATION_MESSAGES,
  CHARACTERIZATION_STATE_EASTMARCH,
  CHARACTERIZATION_STATE_HIGHMOOR,
  characterizationAliasSnapshot,
} from './dataset/fixtures/hierarchical-location-characterization-catalog';
import {
  TEST_GEO_COUNTRY,
  geoOf,
  inStateGeo,
  stateGeo,
} from './dataset/fixtures/placeholder-geo';

const canonicalizer = new RagTextCanonicalizer();

function span(
  text: string,
  fragment: string,
  regionId: string | null,
  geo: PlaceholderGeo | null,
  from = 0,
): CanonicalLocationSpan {
  const start = text.indexOf(fragment, from);
  if (start < 0) {
    throw new Error(`fragment not found: ${fragment}`);
  }
  return { start, end: start + fragment.length, text: fragment, regionId, geo };
}

function current(text: string, mentions: CanonicalLocationSpan[]) {
  return canonicalizer.canonicalizeContext({
    currentText: text,
    currentMentions: mentions,
    currentRawMessageId: 'raw-current',
  });
}

describe('hierarchical placeholder grammar', () => {
  it('STATE_<g> and <TYPE>_<g>_<k> within one state group, by first occurrence', () => {
    const text = 'The Port:\nBayside, Sandmere and again Bayside';
    const result = current(text, [
      span(text, 'The Port', 'state-southport', stateGeo('state-southport')),
      span(text, 'Bayside', 'c-bayside', inStateGeo('state-southport')),
      span(text, 'Sandmere', 'c-sandmere', inStateGeo('state-southport')),
      span(text, 'Bayside', 'c-bayside', inStateGeo('state-southport'), 20),
    ]);

    expect(result.currentCanonicalText).toBe(
      'STATE_1:\nCOMMUNITY_1_1, COMMUNITY_1_2 and again COMMUNITY_1_1',
    );
    expect(result.locationPlaceholders.STATE_1).toMatchObject({
      regionId: 'state-southport',
      regionType: RegionType.STATE,
      stateGroup: 1,
      typeOrdinal: null,
      stateAncestorId: 'state-southport',
      ancestorIds: [TEST_GEO_COUNTRY],
    });
    expect(result.locationPlaceholders.COMMUNITY_1_2).toMatchObject({
      regionId: 'c-sandmere',
      regionType: RegionType.COMMUNITY,
      stateGroup: 1,
      typeOrdinal: 2,
      stateAncestorId: 'state-southport',
      ancestorIds: [TEST_GEO_COUNTRY, 'state-southport'],
    });
  });

  it('a child before its mentioned state still shares the group', () => {
    const text = 'Bayside (Southport state)';
    const result = current(text, [
      span(text, 'Bayside', 'c-bayside', inStateGeo('state-southport')),
      span(
        text,
        'Southport state',
        'state-southport',
        stateGeo('state-southport'),
      ),
    ]);

    expect(result.currentCanonicalText).toBe('COMMUNITY_1_1 (STATE_1)');
  });

  it('real lookup: a region of another state gets another (hidden) group, no correction of the source', () => {
    const snapshot = characterizationAliasSnapshot();
    const mentions = lookupMentionsFromSnapshot({
      snapshot,
      text: CHARACTERIZATION_MESSAGES.eastmarchStormLine,
      sourceId: 'source-characterization',
      defaultRegionId: null,
    });
    const normalized = normalizeMessageText(
      CHARACTERIZATION_MESSAGES.eastmarchStormLine,
    ).normalizedText;
    const result = current(
      normalized,
      locationSpansFromExtractionSnapshot({ locationMentions: mentions }),
    );

    expect(result.currentCanonicalText).toBe(
      'storm line across STATE_1:\n\nCOMMUNITY_2_1 hail and gusts to 90 km/h;\nCOMMUNITY_1_1 heavy rain and gusts.\nCOMMUNITY_1_2 heavy rain.\nCOMMUNITY_1_3 hail, flash flooding on low roads.',
    );
    expect(result.locationPlaceholders.STATE_1?.regionId).toBe(
      CHARACTERIZATION_STATE_EASTMARCH,
    );
    expect(result.locationPlaceholders.COMMUNITY_2_1).toMatchObject({
      regionId: CHARACTERIZATION_COMMUNITY_HEATHERTON,
      stateGroup: 2,
      stateAncestorId: CHARACTERIZATION_STATE_HIGHMOOR,
    });
    // The hidden Highmoor group has no placeholder of its own.
    expect(result.locationPlaceholders.STATE_2).toBeUndefined();
  });

  it('live mentions and the persisted snapshot give the same representation', () => {
    const text = CHARACTERIZATION_MESSAGES.eastmarchStormLine;
    const state = new ProcessingState({
      id: 'raw-current',
      text,
    } as RawMessage);
    state.normalization.text = normalizeMessageText(text).normalizedText;
    state.extraction.locationMentions = lookupMentionsFromSnapshot({
      snapshot: characterizationAliasSnapshot(),
      text,
      sourceId: 'source-characterization',
      defaultRegionId: null,
    });
    const live = current(
      state.normalization.text,
      locationSpansFromExtractionSnapshot({
        locationMentions: state.extraction.locationMentions,
      }),
    );
    const persisted = JSON.parse(
      JSON.stringify(extractionSnapshot(state)),
    ) as unknown;
    const shadow = current(
      state.normalization.text,
      locationSpansFromExtractionSnapshot(persisted),
    );

    expect(shadow.contextRepresentation).toBe(live.contextRepresentation);
    expect(shadow.locationPlaceholders).toEqual(live.locationPlaceholders);
  });

  it('an intermediate DISTRICT keeps the state-group scheme; the chain is only in metadata', () => {
    const district = geoOf('district-port-aldin', RegionType.DISTRICT, [
      { id: TEST_GEO_COUNTRY, type: RegionType.COUNTRY },
      { id: 'state-southport', type: RegionType.STATE },
    ]);
    const community = geoOf('c-bayside', RegionType.COMMUNITY, [
      { id: TEST_GEO_COUNTRY, type: RegionType.COUNTRY },
      { id: 'state-southport', type: RegionType.STATE },
      { id: 'district-port-aldin', type: RegionType.DISTRICT },
    ]);
    const text = 'The Port, Port Aldin District, Bayside';
    const result = current(text, [
      span(text, 'The Port', 'state-southport', stateGeo('state-southport')),
      span(text, 'Port Aldin District', 'district-port-aldin', district),
      span(text, 'Bayside', 'c-bayside', community),
    ]);

    expect(result.currentCanonicalText).toBe(
      'STATE_1, DISTRICT_1_1, COMMUNITY_1_1',
    );
    expect(result.locationPlaceholders.COMMUNITY_1_1?.ancestorIds).toEqual([
      TEST_GEO_COUNTRY,
      'state-southport',
      'district-port-aldin',
    ]);
  });

  it('COUNTRY_<k>, UNGROUPED_<k> and UNRESOLVED_<k> never join a state group', () => {
    const text = 'Arcadia: Outer Isles, Stonewick, Millbrook';
    const result = current(text, [
      span(
        text,
        'Arcadia',
        TEST_GEO_COUNTRY,
        geoOf(TEST_GEO_COUNTRY, RegionType.COUNTRY, []),
      ),
      span(
        text,
        'Outer Isles',
        'c-ungrouped',
        geoOf('c-ungrouped', RegionType.COMMUNITY, [
          { id: TEST_GEO_COUNTRY, type: RegionType.COUNTRY },
        ]),
      ),
      // Resolved but without a proven chain: fail-closed, not guessed.
      span(text, 'Stonewick', 'c-unplaced', null),
      { ...span(text, 'Millbrook', null, null), unresolved: true },
    ]);

    expect(result.currentCanonicalText).toBe(
      'COUNTRY_1: UNGROUPED_1, UNRESOLVED_1, UNRESOLVED_2',
    );
    expect(result.locationPlaceholders.COUNTRY_1).toMatchObject({
      regionType: RegionType.COUNTRY,
      stateGroup: null,
      typeOrdinal: 1,
      stateAncestorId: null,
    });
    expect(result.locationPlaceholders.UNGROUPED_1).toMatchObject({
      stateGroup: null,
      typeOrdinal: 1,
      stateAncestorId: null,
    });
    expect(result.locationPlaceholders.UNRESOLVED_1).toMatchObject({
      regionId: 'c-unplaced',
      unresolved: true,
    });
    expect(
      result.locationPlaceholders.UNRESOLVED_1?.stateGroup,
    ).toBeUndefined();
    expect(result.locationPlaceholders.UNRESOLVED_2).toMatchObject({
      regionId: null,
      unresolved: true,
    });
  });

  it('reply occurrences follow the current message and share its groups', () => {
    const now = 'Still over Bayside';
    const parent = 'The Port: Sandmere and Northgate';
    const result = canonicalizer.canonicalizeContext({
      currentText: now,
      currentMentions: [
        span(now, 'Bayside', 'c-bayside', inStateGeo('state-southport')),
      ],
      replies: [
        {
          text: parent,
          mentions: [
            span(
              parent,
              'The Port',
              'state-southport',
              stateGeo('state-southport'),
            ),
            span(
              parent,
              'Sandmere',
              'c-sandmere',
              inStateGeo('state-southport'),
            ),
            span(
              parent,
              'Northgate',
              'c-northgate',
              inStateGeo('state-northfield'),
            ),
          ],
          rawMessageId: 'raw-parent',
          depth: 1,
        },
      ],
    });

    expect(result.currentCanonicalText).toBe('Still over COMMUNITY_1_1');
    expect(result.replyItems[0]?.canonicalText).toBe(
      'STATE_1: COMMUNITY_1_2 and COMMUNITY_2_1',
    );
  });

  it('keeps every character outside location spans byte-for-byte', () => {
    const text = '⚠️ The Port:\n\n  Bayside — 2x fires!!! (still)';
    const result = current(text, [
      span(text, 'The Port', 'state-southport', stateGeo('state-southport')),
      span(text, 'Bayside', 'c-bayside', inStateGeo('state-southport')),
    ]);
    const placeholders = ['STATE_1', 'COMMUNITY_1_1'];
    const outside = result.currentCanonicalText.split(
      new RegExp(placeholders.join('|')),
    );
    const original = text.split(/The Port|Bayside/);

    expect(result.currentCanonicalText).toContain(
      'STATE_1:\n\n  COMMUNITY_1_1 — 2x fires!!! (still)',
    );
    expect(outside.slice(1)).toEqual(original.slice(1));
  });
});

describe('persisted regionGeo is validated, never repaired', () => {
  const text = 'Wildfire near Bayside';
  const at = text.indexOf('Bayside');

  function placeholdersFor(regionGeo: Record<string, unknown>) {
    return current(
      text,
      locationSpansFromExtractionSnapshot({
        locationMentions: [
          {
            text: 'Bayside',
            start: at,
            end: at + 'Bayside'.length,
            regionId: 'c-ch',
            regionIds: ['c-ch'],
            regionGeo: { 'c-ch': regionGeo },
          },
        ],
      }),
    ).locationPlaceholders;
  }

  it('a consistent typed ancestry resolves', () => {
    expect(
      Object.keys(placeholdersFor({ ...inStateGeo('s-southport') })),
    ).toEqual(['COMMUNITY_1_1']);
  });

  it.each([
    [
      'ancestorIds disagree with the typed ancestry',
      { ...inStateGeo('s-southport'), ancestorIds: [TEST_GEO_COUNTRY] },
    ],
    [
      'no typed ancestry (bare id list)',
      {
        regionType: RegionType.COMMUNITY,
        ancestorIds: [TEST_GEO_COUNTRY, 's-southport'],
        stateAncestorId: 's-southport',
      },
    ],
    [
      'wrong type order',
      geoOf('c-ch', RegionType.COMMUNITY, [
        { id: 's-southport', type: RegionType.STATE },
        { id: TEST_GEO_COUNTRY, type: RegionType.COUNTRY },
      ]),
    ],
    [
      'a hidden STATE while claiming no state ancestor',
      {
        ...inStateGeo('s-southport'),
        stateAncestorId: null,
      },
    ],
  ])('%s → UNRESOLVED_1 (fail-closed)', (_, regionGeo) => {
    const placeholders = placeholdersFor(regionGeo as Record<string, unknown>);
    expect(Object.keys(placeholders)).toEqual(['UNRESOLVED_1']);
    expect(placeholders.UNRESOLVED_1).toMatchObject({
      regionId: 'c-ch',
      unresolved: true,
    });
  });
});

describe('grammar helpers', () => {
  it('parses exactly the grammar and nothing else', () => {
    expect(parseHierarchicalPlaceholder('STATE_2')).toEqual({
      kind: 'STATE',
      stateGroup: 2,
    });
    expect(parseHierarchicalPlaceholder('SETTLEMENT_3_4')).toEqual({
      kind: 'IN_STATE',
      regionType: RegionType.SETTLEMENT,
      stateGroup: 3,
      typeOrdinal: 4,
    });
    expect(parseHierarchicalPlaceholder('COUNTRY_1')).toEqual({
      kind: 'COUNTRY',
      typeOrdinal: 1,
    });
    expect(parseHierarchicalPlaceholder('UNGROUPED_1')).toEqual({
      kind: 'UNGROUPED',
      typeOrdinal: 1,
    });
    expect(parseHierarchicalPlaceholder('UNRESOLVED_2')).toEqual({
      kind: 'UNRESOLVED',
      ordinal: 2,
    });
    for (const bad of [
      'LOC_1',
      'STATE_0',
      'STATE_1_1',
      'COMMUNITY_1',
      'COUNTRY_1_1',
      'BLOCK_1',
      'state_1',
    ]) {
      expect(parseHierarchicalPlaceholder(bad)).toBeNull();
    }
  });

  it('recognises hierarchical labels only, not flat LOC_n or arbitrary text', () => {
    expect(isLocationPlaceholderLabel('COMMUNITY_1_2')).toBe(true);
    expect(isLocationPlaceholderLabel(' state_3 ')).toBe(true);
    expect(isLocationPlaceholderLabel(' loc_3 ')).toBe(false);
    expect(isLocationPlaceholderLabel('Port Aldin')).toBe(false);
  });

  it('derives the next name from the mapping only', () => {
    expect(nextHierarchicalPlaceholder({}, null).key).toBe('UNRESOLVED_1');
    expect(
      nextHierarchicalPlaceholder(
        {
          STATE_1: {
            regionType: RegionType.STATE,
            stateGroup: 1,
            stateAncestorId: 's1',
          },
          COMMUNITY_2_1: {
            regionType: RegionType.COMMUNITY,
            stateGroup: 2,
            stateAncestorId: 's2',
          },
        },
        inStateGeo('s2'),
      ).key,
    ).toBe('COMMUNITY_2_2');
  });
});
