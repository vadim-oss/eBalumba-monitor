import { RegionType } from '../../common/enums';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { lookupMentionsFromSnapshot } from '../testing/lookup-mentions-from-snapshot';
import { extractionSnapshot } from '../message-understanding.service';
import { normalizeMessageText } from '../nodes/normalize-message.node';
import { replyContextChainSnapshot } from '../reply-context-chain';
import { ProcessingState } from '../state/processing-state';
import { mentionRegionGeo } from './mention-region-geo';
import {
  CHARACTERIZATION_COMMUNITY_HEATHERTON,
  CHARACTERIZATION_COMMUNITY_SEABROOK,
  CHARACTERIZATION_COUNTRY_ARCADIA,
  CHARACTERIZATION_MESSAGES,
  CHARACTERIZATION_STATE_EASTMARCH,
  CHARACTERIZATION_STATE_ARCADIA_CITY,
  CHARACTERIZATION_STATE_WESTHAVEN,
  CHARACTERIZATION_STATE_HIGHMOOR,
  characterizationAliasSnapshot,
} from '../../rag/dataset/fixtures/hierarchical-location-characterization-catalog';

function lookup(text: string) {
  return lookupMentionsFromSnapshot({
    snapshot: characterizationAliasSnapshot(),
    text,
    sourceId: 'source-characterization',
    defaultRegionId: null,
  });
}

/**
 * Both index hits of "arcadia city" (the city-state and the hamlet of
 * Seabrook). Location tiers resolve the phrase, so an ambiguous mention is
 * built from them explicitly.
 */
function arcadiaCityCandidates(): IndexedLocationPhrase[] {
  return (
    characterizationAliasSnapshot().byFirstToken.get('arcadia') ?? []
  ).filter((hit) => hit.normalizedPhrase === 'arcadia city');
}

describe('alias index hits carry the proven administrative chain', () => {
  it('every hit of the index has a chain matching its region', () => {
    const snapshot = characterizationAliasSnapshot();
    const hits = [...snapshot.byFirstToken.values()].flat();

    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      expect(hit.administrative).toMatchObject({
        ok: true,
        regionId: hit.region.id,
      });
    }
  });
});

describe('mentionRegionGeo', () => {
  it('keys the resolved hit and candidates by region, sorted, from the real lookup', () => {
    const [header, heatherton] = lookup(
      CHARACTERIZATION_MESSAGES.eastmarchStormLine,
    );

    expect(
      mentionRegionGeo([header?.resolvedHit, ...(header?.candidates ?? [])]),
    ).toEqual({
      [CHARACTERIZATION_STATE_EASTMARCH]: {
        regionType: RegionType.STATE,
        ancestors: [
          { id: CHARACTERIZATION_COUNTRY_ARCADIA, type: RegionType.COUNTRY },
        ],
        ancestorIds: [CHARACTERIZATION_COUNTRY_ARCADIA],
        stateAncestorId: CHARACTERIZATION_STATE_EASTMARCH,
      },
    });
    // The source's geography error stays visible: Heatherton is Highmoor.
    expect(
      mentionRegionGeo([
        heatherton?.resolvedHit,
        ...(heatherton?.candidates ?? []),
      ]),
    ).toEqual({
      [CHARACTERIZATION_COMMUNITY_HEATHERTON]: {
        regionType: RegionType.COMMUNITY,
        ancestors: [
          { id: CHARACTERIZATION_COUNTRY_ARCADIA, type: RegionType.COUNTRY },
          { id: CHARACTERIZATION_STATE_HIGHMOOR, type: RegionType.STATE },
        ],
        ancestorIds: [
          CHARACTERIZATION_COUNTRY_ARCADIA,
          CHARACTERIZATION_STATE_HIGHMOOR,
        ],
        stateAncestorId: CHARACTERIZATION_STATE_HIGHMOOR,
      },
    });
  });

  it('keeps every candidate of an ambiguous mention, without choosing one', () => {
    const geo = mentionRegionGeo([null, ...arcadiaCityCandidates()]);
    expect(Object.keys(geo)).toEqual(
      [
        CHARACTERIZATION_COMMUNITY_SEABROOK,
        CHARACTERIZATION_STATE_ARCADIA_CITY,
      ].sort(),
    );
    expect(geo[CHARACTERIZATION_COMMUNITY_SEABROOK]?.stateAncestorId).toBe(
      CHARACTERIZATION_STATE_WESTHAVEN,
    );
  });

  it('leaves out hits without a proven chain', () => {
    const bare = {
      region: { id: 'bare', type: RegionType.COMMUNITY },
    } as unknown as IndexedLocationPhrase;
    const failed = {
      region: { id: 'failed', type: RegionType.COMMUNITY },
      administrative: { ok: false, regionId: 'failed', reason: 'CYCLE' },
    } as unknown as IndexedLocationPhrase;

    expect(mentionRegionGeo([bare, failed, null, undefined])).toEqual({});
  });
});

describe('snapshots persist regionGeo', () => {
  it('extraction snapshot keeps the chain of each mention', () => {
    const text = CHARACTERIZATION_MESSAGES.eastmarchStormLine;
    const state = new ProcessingState({ id: 'raw-1', text } as RawMessage);
    state.normalization.text = normalizeMessageText(text).normalizedText;
    state.extraction.locationMentions = lookup(text);

    const snapshot = extractionSnapshot(state) as {
      locationMentions: Array<{
        regionId: string;
        regionGeo: Record<string, unknown>;
      }>;
    };
    const heatherton = snapshot.locationMentions[1];
    expect(heatherton?.regionId).toBe(CHARACTERIZATION_COMMUNITY_HEATHERTON);
    expect(heatherton?.regionGeo).toEqual({
      [CHARACTERIZATION_COMMUNITY_HEATHERTON]: {
        regionType: RegionType.COMMUNITY,
        ancestors: [
          { id: CHARACTERIZATION_COUNTRY_ARCADIA, type: RegionType.COUNTRY },
          { id: CHARACTERIZATION_STATE_HIGHMOOR, type: RegionType.STATE },
        ],
        ancestorIds: [
          CHARACTERIZATION_COUNTRY_ARCADIA,
          CHARACTERIZATION_STATE_HIGHMOOR,
        ],
        stateAncestorId: CHARACTERIZATION_STATE_HIGHMOOR,
      },
    });
    // Survives the JSON round trip of a persisted snapshot.
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it('reply snapshot keeps the chain of each reply mention', () => {
    const text = CHARACTERIZATION_MESSAGES.lakeshireWillowbank;
    // "arcadia city" kept ambiguous on purpose: both candidates' chains must persist.
    const mentions = lookup(text).map((mention) =>
      mention.normalizedPhrase === 'arcadia city'
        ? { ...mention, resolvedHit: null, candidates: arcadiaCityCandidates() }
        : mention,
    );
    const snapshot = replyContextChainSnapshot(
      [
        {
          rawMessageId: 'raw-parent',
          externalMessageId: 'ext-parent',
          text,
          publishedAt: new Date(0),
          depth: 1,
          relation: 'REPLY',
          locationMentions: mentions,
        },
      ],
      { truncated: false, stopReason: 'ROOT', missingAncestor: false },
    );

    const [stateCandidate, willowbank, arcadiaCity] =
      snapshot.items[0]?.locationCandidates ?? [];
    expect(Object.keys(stateCandidate?.regionGeo ?? {})).toHaveLength(1);
    expect(Object.values(willowbank?.regionGeo ?? {})[0]).toMatchObject({
      regionType: RegionType.COMMUNITY,
    });
    expect(Object.keys(arcadiaCity?.regionGeo ?? {})).toHaveLength(2);
  });
});
