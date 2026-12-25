import {
  OfficialAlertCoverageIndex,
  OfficialAlertCoverageMode,
  officialAlertPublicId,
} from './official-alert-coverage';
import { COVERAGE_IDS, coverageRegions } from './__fixtures__/coverage-regions';

describe('OfficialAlertCoverageIndex', () => {
  const index = OfficialAlertCoverageIndex.fromRegions(coverageRegions());

  it('covers a state directly and every community of the state by inheritance', () => {
    expect(index.coverageFor('LAKESHIRE')).toEqual([
      {
        regionId: COVERAGE_IDS.lakeshire,
        mode: OfficialAlertCoverageMode.DIRECT,
      },
      {
        regionId: COVERAGE_IDS.lakeshireHarbour,
        mode: OfficialAlertCoverageMode.INHERITED_STATE,
      },
      {
        regionId: COVERAGE_IDS.pierHeights,
        mode: OfficialAlertCoverageMode.INHERITED_STATE,
      },
      {
        regionId: COVERAGE_IDS.reedBay,
        mode: OfficialAlertCoverageMode.INHERITED_STATE,
      },
    ]);
  });

  it('covers the communities of a district and tints the parent state', () => {
    expect(index.coverageFor('HARBOUR_DISTRICT')).toEqual([
      {
        regionId: COVERAGE_IDS.lakeshireHarbour,
        mode: OfficialAlertCoverageMode.INHERITED_DISTRICT,
      },
      {
        regionId: COVERAGE_IDS.pierHeights,
        mode: OfficialAlertCoverageMode.INHERITED_DISTRICT,
      },
      {
        regionId: COVERAGE_IDS.lakeshire,
        mode: OfficialAlertCoverageMode.OVERVIEW_STATE,
      },
    ]);
  });

  it('covers a community without its own code through its district', () => {
    const coverage = index.coverageFor('NORTH_SHORE_DISTRICT');
    expect(coverage[0]).toEqual({
      regionId: COVERAGE_IDS.reedBay,
      mode: OfficialAlertCoverageMode.INHERITED_DISTRICT,
    });
  });

  it('covers a community directly and tints the parent state', () => {
    expect(index.coverageFor('PIER_HEIGHTS')).toEqual([
      {
        regionId: COVERAGE_IDS.pierHeights,
        mode: OfficialAlertCoverageMode.DIRECT,
      },
      {
        regionId: COVERAGE_IDS.lakeshire,
        mode: OfficialAlertCoverageMode.OVERVIEW_STATE,
      },
    ]);
  });

  it('returns no coverage for an unknown code or the country', () => {
    expect(index.has('ATLANTIS')).toBe(false);
    expect(index.coverageFor('ATLANTIS')).toEqual([]);
    expect(index.coverageFor('ARCADIA')).toEqual([]);
  });

  it('lets only state, district and community codes carry alerts', () => {
    expect(index.carriesAlerts('LAKESHIRE')).toBe(true);
    expect(index.carriesAlerts('LAKESHIRE_HARBOUR')).toBe(true);
    expect(index.has('ARCADIA')).toBe(true);
    expect(index.carriesAlerts('ARCADIA')).toBe(false);
    expect(index.carriesAlerts('ATLANTIS')).toBe(false);
  });

  it('closes the state and its communities on a state all-clear', () => {
    expect(index.closingTargetsFor('LAKESHIRE')).toEqual({
      stateIds: [COVERAGE_IDS.lakeshire],
      communityIds: [
        COVERAGE_IDS.lakeshireHarbour,
        COVERAGE_IDS.pierHeights,
        COVERAGE_IDS.reedBay,
      ],
    });
  });

  it('never closes the overview state on a district or community all-clear', () => {
    expect(index.closingTargetsFor('HARBOUR_DISTRICT')).toEqual({
      stateIds: [],
      communityIds: [COVERAGE_IDS.lakeshireHarbour, COVERAGE_IDS.pierHeights],
    });
    expect(index.closingTargetsFor('PIER_HEIGHTS')).toEqual({
      stateIds: [],
      communityIds: [COVERAGE_IDS.pierHeights],
    });
  });

  it('lists paint target codes starting with the alert region itself', () => {
    expect(index.paintTargetCodesFor('HARBOUR_DISTRICT')).toEqual([
      'HARBOUR_DISTRICT',
      'LAKESHIRE_HARBOUR',
      'PIER_HEIGHTS',
      'LAKESHIRE',
    ]);
    expect(index.paintTargetCodesFor('ATLANTIS')).toEqual(['ATLANTIS']);
  });

  it('exposes names and the nearest coded parent for the debug tree', () => {
    expect(index.nameOf('LAKESHIRE_HARBOUR')).toBe('Lakeshire Harbour');
    expect(index.parentCodeOf('LAKESHIRE_HARBOUR')).toBe('HARBOUR_DISTRICT');
    expect(index.parentCodeOf('HARBOUR_DISTRICT')).toBe('LAKESHIRE');
    expect(index.parentCodeOf('LAKESHIRE')).toBe('ARCADIA');
    expect(index.parentCodeOf('ARCADIA')).toBeUndefined();
  });

  it('is empty before regions are loaded', () => {
    const empty = OfficialAlertCoverageIndex.empty();
    expect(empty.coverageFor('LAKESHIRE')).toEqual([]);
    expect(empty.closingTargetsFor('LAKESHIRE')).toEqual({
      stateIds: [],
      communityIds: [],
    });
  });
});

describe('officialAlertPublicId', () => {
  it('is a stable v5-shaped UUID that differs per region code', () => {
    const lakeshire = officialAlertPublicId('LAKESHIRE');
    expect(lakeshire).toBe(officialAlertPublicId('LAKESHIRE'));
    expect(lakeshire).not.toBe(officialAlertPublicId('EASTMARCH'));
    expect(lakeshire).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
