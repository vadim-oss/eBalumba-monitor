import { AliasKind, SeedOrigin, RegionType, ThreatType } from '../common/enums';
import {
  findLocationPhraseSpans,
  tokenizeLocationText,
} from './location-alias-phrase';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { buildLocationMentions } from '../processing/claims/location-mentions';
import { DeterministicExtractionNode } from '../processing/nodes/deterministic-extraction.node';
import { normalizeMessageText } from '../processing/nodes/normalize-message.node';
import { ProcessingState } from '../processing/state/processing-state';
import { dropCoveredLocationMatches } from './drop-covered-location-matches';
import { LocationAlias } from './entities/location-alias.entity';
import { Region } from './entities/region.entity';
import {
  buildLocationAliasIndex,
  matchLocationAliases,
} from './location-alias-index';

function region(id: string, type: RegionType, parentId: string | null): Region {
  return {
    id,
    name: id,
    type,
    parentId,
    code: id,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function alias(phrase: string, regionId: string): LocationAlias {
  return {
    id: `${phrase}-${regionId}`,
    phrase,
    normalizedPhrase: phrase,
    kind: AliasKind.SETTLEMENT,
    regionId,
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    confidence: 0.96,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
  };
}

const INDEX = buildLocationAliasIndex(
  [
    alias('stow', 'stow'),
    alias('stow-on-mere', 'stow-on-mere'),
    alias('westhaven', 'westhaven'),
    alias('lakeshire', 'lakeshire'),
    alias('oakridge', 'oakridge'),
    alias('oakridge district', 'westhaven-oakridge-district'),
    alias('north bank', 'north-bank'),
  ],
  [
    region('arcadia', RegionType.COUNTRY, null),
    region('westhaven', RegionType.STATE, 'arcadia'),
    region('lakeshire', RegionType.STATE, 'arcadia'),
    region('westhaven-oakridge-district', RegionType.DISTRICT, 'westhaven'),
    ...['stow', 'stow-on-mere', 'oakridge', 'north-bank'].map((id) =>
      region(id, RegionType.COMMUNITY, 'lakeshire'),
    ),
  ],
);

function matchedRegions(text: string): string[] {
  const haystack = normalizeMessageText(text).normalizedText;
  const ids = dropCoveredLocationMatches(
    haystack,
    matchLocationAliases(INDEX, haystack),
  ).map((item) => item.region.id);
  return [...new Set(ids)].sort();
}

function mentionTexts(text: string): string[] {
  const haystack = normalizeMessageText(text).normalizedText;
  const matches = dropCoveredLocationMatches(
    haystack,
    matchLocationAliases(INDEX, haystack),
  );
  return buildLocationMentions({
    haystack,
    resolved: matches,
    ambiguous: [],
  }).map((mention) => mention.text);
}

describe('location tokens and spans with hyphens', () => {
  it('keeps a hyphenated word whole and adds its parts', () => {
    expect(tokenizeLocationText('stow-on-mere district')).toEqual([
      'stow-on-mere',
      'stow',
      'on',
      'mere',
      'district',
    ]);
  });

  it('does not match a part of a hyphenated word that is not a route', () => {
    const known = (phrase: string) => phrase === 'stow';
    expect(findLocationPhraseSpans('stow-on-mere', 'stow', known)).toEqual([]);
    expect(
      findLocationPhraseSpans('stow and stow-on-mere', 'stow', known),
    ).toEqual([{ start: 0, end: 4 }]);
  });

  it('matches parts of a route when every part is a known place', () => {
    const known = (phrase: string) =>
      ['westhaven', 'lakeshire'].includes(phrase);
    expect(
      findLocationPhraseSpans('westhaven-lakeshire', 'lakeshire', known),
    ).toEqual([{ start: 10, end: 19 }]);
  });
});

describe('location matching with hyphenated names and districts', () => {
  it('finds the whole hyphenated name, not its first part', () => {
    expect(matchedRegions('Hail in Stow-on-Mere (Lakeshire state)')).toEqual([
      'lakeshire',
      'stow-on-mere',
    ]);
    expect(mentionTexts('Hail in Stow-on-Mere')).toEqual(['stow-on-mere']);
  });

  it('gives no place for an unknown hyphenated word instead of its first part', () => {
    expect(matchedRegions('Hail near Stow-on-Merewood')).toEqual([]);
  });

  it('finds both places of a route', () => {
    expect(
      matchedRegions('Storm cell on the Westhaven-Lakeshire route'),
    ).toEqual(['lakeshire', 'westhaven']);
    expect(mentionTexts('Storm cell on the Westhaven-Lakeshire route')).toEqual(
      ['westhaven', 'lakeshire'],
    );
  });

  it('gives no place for directions and other hyphenated words', () => {
    expect(
      matchedRegions('Storm cells moving south-west, two-three cells'),
    ).toEqual([]);
  });

  it('resolves "Oakridge District" to the district, not the city', () => {
    expect(matchedRegions('Flash flood in Oakridge District')).toEqual([
      'westhaven-oakridge-district',
    ]);
    expect(matchedRegions('Flash flood in Oakridge')).toEqual(['oakridge']);
  });

  it('keeps a place whose name starts with a compass word', () => {
    expect(matchedRegions('Hail near North Bank moving north')).toEqual([
      'north-bank',
    ]);
  });
});

describe('threat words next to hyphenated places', () => {
  async function threatTypes(text: string): Promise<Array<ThreatType | null>> {
    const state = new ProcessingState({ id: 'raw', text } as RawMessage);
    state.normalization.text = normalizeMessageText(text).normalizedText;
    await new DeterministicExtractionNode().execute(state);
    return state.extraction.threatMentions.map((mention) => mention.threatType);
  }

  it('still detects hazards in a message about a hyphenated place', async () => {
    expect(await threatTypes('Funnel cloud over Stow-on-Mere')).toContain(
      ThreatType.STORM_TORNADO,
    );
    expect(
      await threatTypes('Flash flood on the Westhaven-Lakeshire road'),
    ).toContain(ThreatType.FLOOD_FLASH);
  });
});
