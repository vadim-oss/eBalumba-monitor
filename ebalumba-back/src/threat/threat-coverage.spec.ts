import { ThreatScope } from '../common/enums';
import {
  applySelectedRegionEventFilter,
  SELECTED_REGION_COUNTRY_IDS_SQL,
} from './threat-coverage';
import {
  eventIsRelevantForSelectedRegions,
  type ThreatCoverageEvent,
  type ThreatCoverageSelectedRegion,
} from './testing/threat-coverage.reference';

const ARCADIA_CITY = 'arcadia-city';
const LAKESHIRE = 'lakeshire';
const WILLOWBANK = 'willowbank';
const PORT_ISLE = 'portIsle';
const SOUTHPORT = 'southport';
const EASTMARCH = 'eastmarch';

const arcadiaCity: ThreatCoverageSelectedRegion = {
  id: ARCADIA_CITY,
  threatCoverageParentId: LAKESHIRE,
};
const lakeshire: ThreatCoverageSelectedRegion = {
  id: LAKESHIRE,
  threatCoverageParentId: null,
  countryId: 'country-arcadia',
};
const portIsle: ThreatCoverageSelectedRegion = {
  id: PORT_ISLE,
  threatCoverageParentId: SOUTHPORT,
};
const southport: ThreatCoverageSelectedRegion = {
  id: SOUTHPORT,
  threatCoverageParentId: null,
};
const eastmarch: ThreatCoverageSelectedRegion = {
  id: EASTMARCH,
  threatCoverageParentId: null,
  countryId: 'country-arcadia',
};
const northreach: ThreatCoverageSelectedRegion = {
  id: 'northreach',
  threatCoverageParentId: null,
  countryId: 'country-borealia',
};

const lakeshireStateEvent: ThreatCoverageEvent = {
  stateId: LAKESHIRE,
  communityId: null,
  scopeType: ThreatScope.STATE,
};
const willowbankCommunityEvent: ThreatCoverageEvent = {
  stateId: LAKESHIRE,
  communityId: WILLOWBANK,
  scopeType: ThreatScope.COMMUNITY,
};
const arcadiaCityStateEvent: ThreatCoverageEvent = {
  stateId: ARCADIA_CITY,
  communityId: null,
  scopeType: ThreatScope.STATE,
};
const southportStateEvent: ThreatCoverageEvent = {
  stateId: SOUTHPORT,
  communityId: null,
  scopeType: ThreatScope.STATE,
};
const portIsleStateEvent: ThreatCoverageEvent = {
  stateId: PORT_ISLE,
  communityId: null,
  scopeType: ThreatScope.STATE,
};
const eastmarchStateEvent: ThreatCoverageEvent = {
  stateId: EASTMARCH,
  communityId: null,
  scopeType: ThreatScope.STATE,
};
const countryEvent: ThreatCoverageEvent = {
  countryId: 'country-arcadia',
  stateId: null,
  communityId: null,
  scopeType: ThreatScope.COUNTRY,
};

describe('GET /threats/current coverage relevance', () => {
  it('returns Lakeshire STATE events when Arcadia City is selected', () => {
    expect(
      eventIsRelevantForSelectedRegions(lakeshireStateEvent, [arcadiaCity]),
    ).toBe(true);
  });

  it('does not return Willowbank COMMUNITY events when Arcadia City is selected', () => {
    expect(
      eventIsRelevantForSelectedRegions(willowbankCommunityEvent, [
        arcadiaCity,
      ]),
    ).toBe(false);
  });

  it('does not return Arcadia City events when Lakeshire is selected', () => {
    expect(
      eventIsRelevantForSelectedRegions(arcadiaCityStateEvent, [lakeshire]),
    ).toBe(false);
  });

  it('still returns the city-state own STATE event for Arcadia City', () => {
    expect(
      eventIsRelevantForSelectedRegions(arcadiaCityStateEvent, [arcadiaCity]),
    ).toBe(true);
  });

  it('inherits the coverage parent STATE events and not the reverse', () => {
    expect(
      eventIsRelevantForSelectedRegions(southportStateEvent, [portIsle]),
    ).toBe(true);
    expect(
      eventIsRelevantForSelectedRegions(portIsleStateEvent, [southport]),
    ).toBe(false);
  });

  it('leaves a normal STATE without threatCoverageParentId unchanged', () => {
    expect(
      eventIsRelevantForSelectedRegions(eastmarchStateEvent, [eastmarch]),
    ).toBe(true);
    expect(
      eventIsRelevantForSelectedRegions(lakeshireStateEvent, [eastmarch]),
    ).toBe(false);
  });

  it('treats a COUNTRY event as relevant for the selected states of that country only', () => {
    expect(eventIsRelevantForSelectedRegions(countryEvent, [eastmarch])).toBe(
      true,
    );
    expect(eventIsRelevantForSelectedRegions(countryEvent, [lakeshire])).toBe(
      true,
    );
    expect(eventIsRelevantForSelectedRegions(countryEvent, [northreach])).toBe(
      false,
    );
  });
});

describe('coverage SQL helpers', () => {
  it('keeps the coverage parent out of the region ids it binds', () => {
    const calls: Array<{ sql: string; params: Record<string, unknown> }> = [];
    const qb = {
      andWhere(sql: string, params?: Record<string, unknown>) {
        calls.push({ sql, params: params ?? {} });
        return qb;
      },
    };
    applySelectedRegionEventFilter(qb as never, [ARCADIA_CITY]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params.regionIds).toEqual([ARCADIA_CITY]);
    expect(calls[0]?.params.regionIds).not.toContain(LAKESHIRE);
  });

  it('matches COUNTRY events only through the country ancestors of the selection', () => {
    const calls: string[] = [];
    const qb = {
      andWhere(sql: string) {
        calls.push(sql);
        return qb;
      },
    };
    applySelectedRegionEventFilter(qb as never, [EASTMARCH]);
    expect(calls[0]).toContain(SELECTED_REGION_COUNTRY_IDS_SQL);
    expect(calls[0]).not.toMatch(
      /OR "event"\."scope_type" = :countryScope\s*\n\s*OR/,
    );
  });
});
