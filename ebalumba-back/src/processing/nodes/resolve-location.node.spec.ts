import { RegionType } from '../../common/enums';
import { Region } from '../../geo/entities/region.entity';
import { LocationAlias } from '../../geo/entities/location-alias.entity';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ResolveLocationNode } from './resolve-location.node';
import { LookupAliasesNode } from './lookup-aliases.node';
import { buildLocationAliasIndex } from '../../geo/location-alias-index';
import { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import { normalizeMessageText } from './normalize-message.node';

function region(overrides: Partial<Region>): Region {
  return {
    id: 'region-id',
    name: 'Southport',
    type: RegionType.STATE,
    code: 'SOUTHPORT',
    parentId: null,
    ...overrides,
  } as Region;
}

function createIndex(
  regions: Region[],
  aliases: LocationAlias[] = [],
): LocationAliasIndexService {
  const snapshot = buildLocationAliasIndex(aliases, regions);
  return {
    getSnapshot: jest.fn(async () => snapshot),
    invalidate: jest.fn(),
  } as unknown as LocationAliasIndexService;
}

function createState(text: string): ProcessingState {
  const normalized = normalizeMessageText(text);
  const state = new ProcessingState({
    id: 'raw-1',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = normalized.normalizedText;
  return state;
}

async function resolveText(params: {
  text: string;
  regions: Region[];
  aliases?: LocationAlias[];
  defaultRegionId?: string | null;
}): Promise<ProcessingState> {
  const index = createIndex(params.regions, params.aliases ?? []);
  const lookup = new LookupAliasesNode(index);
  const node = new ResolveLocationNode(index);
  const state = createState(params.text);
  state.message.defaultRegionId = params.defaultRegionId ?? null;
  await lookup.execute(state);
  await node.execute(state);
  return state;
}

describe('ResolveLocationNode default_region_id', () => {
  const southport = region({ id: 'state-southport', name: 'Southport' });
  const lakeshire = region({
    id: 'state-lakeshire',
    name: 'Lakeshire',
    code: 'LAKESHIRE',
  });

  it('uses the source default region when the text has no place name', async () => {
    const state = await resolveText({
      text: 'high winds in the area',
      regions: [southport, lakeshire],
      defaultRegionId: southport.id,
    });

    expect(state.location.usedDefaultRegion).toBe(true);
    expect(state.location.defaultClaimLocation?.stateId).toBe(southport.id);
    expect(state.location.resolution?.method).toBe('DEFAULT_REGION');
  });

  it('does not override an explicit place name from the text', async () => {
    const state = await resolveText({
      text: 'tornado heading to Lakeshire',
      regions: [southport, lakeshire],
      defaultRegionId: southport.id,
    });

    expect(state.location.usedDefaultRegion).toBe(false);
    expect(state.location.hits[0]?.region.id).toBe(lakeshire.id);
    expect(state.location.resolution?.method).toBe('REGION_NAME');
  });

  it('does not treat a catalog COUNTRY region as the message location', async () => {
    const arcadia = region({
      id: 'country-arcadia',
      name: 'Arcadia',
      type: RegionType.COUNTRY,
      code: 'ARCADIA',
      parentId: null,
    });
    const state = await resolveText({
      text: 'high winds in the area',
      regions: [arcadia, southport],
      defaultRegionId: southport.id,
    });

    expect(state.location.usedDefaultRegion).toBe(true);
    expect(state.location.defaultClaimLocation?.stateId).toBe(southport.id);
    expect(state.location.countryClaimLocation?.countryId).toBe(arcadia.id);
    expect(state.location.hits).toEqual([]);
  });

  it('fills the full parent chain of a SETTLEMENT default region', async () => {
    const arcadia = region({
      id: 'country-arcadia',
      name: 'Arcadia',
      type: RegionType.COUNTRY,
      code: 'ARCADIA',
    });
    const state = region({
      id: 'state-southport',
      parentId: arcadia.id,
    });
    const district = region({
      id: 'district-south-coast',
      name: 'South Coast',
      type: RegionType.DISTRICT,
      code: 'SOUTH_COAST',
      parentId: state.id,
    });
    const community = region({
      id: 'community-port-aldin',
      name: 'Port Aldin',
      type: RegionType.COMMUNITY,
      code: 'PORT_ALDIN',
      parentId: district.id,
    });
    const settlement = region({
      id: 'settlement-saltmere',
      name: 'Saltmere',
      type: RegionType.SETTLEMENT,
      code: 'SALTMERE',
      parentId: community.id,
    });
    const resolved = await resolveText({
      text: 'high winds in the area',
      regions: [arcadia, state, district, community, settlement],
      defaultRegionId: settlement.id,
    });

    expect(resolved.location.usedDefaultRegion).toBe(true);
    expect(resolved.location.defaultClaimLocation).toEqual({
      countryId: arcadia.id,
      stateId: state.id,
      communityId: community.id,
      settlementId: settlement.id,
    });
  });

  it('keeps the state of a COMMUNITY default region behind a district', async () => {
    const southport = region({ id: 'state-southport' });
    const district = region({
      id: 'district-south-coast',
      name: 'South Coast',
      type: RegionType.DISTRICT,
      code: 'SOUTH_COAST',
      parentId: southport.id,
    });
    const community = region({
      id: 'community-port-aldin',
      name: 'Port Aldin',
      type: RegionType.COMMUNITY,
      code: 'PORT_ALDIN',
      parentId: district.id,
    });
    const resolved = await resolveText({
      text: 'high winds in the area',
      regions: [southport, district, community],
      defaultRegionId: community.id,
    });

    expect(resolved.location.defaultClaimLocation).toEqual({
      countryId: null,
      stateId: southport.id,
      communityId: community.id,
      settlementId: null,
    });
  });
});
