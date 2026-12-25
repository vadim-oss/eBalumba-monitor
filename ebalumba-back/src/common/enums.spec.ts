import { InfoHorizon, ThreatScope, ThreatType } from './enums';

describe('ThreatType catalog', () => {
  const catalog = Object.values(ThreatType);

  it('contains only the canonical threat types', () => {
    expect(catalog).toEqual([
      'UNKNOWN',
      'STORM',
      'STORM_WIND',
      'STORM_TORNADO',
      'STORM_LIGHTNING',
      'STORM_HAIL',
      'FLOOD',
      'FLOOD_FLASH',
      'FLOOD_COASTAL',
      'FLOOD_RIVER',
      'FLOOD_SURGE',
      'WILDFIRE',
      'ROAD_INCIDENT',
      'OUTAGE',
      'PUBLIC_SAFETY',
      'HAZMAT',
      'RADIATION',
      'CUSTOM',
    ]);
  });
});

describe('scope and INFO horizon catalogs', () => {
  it('includes COUNTRY in ThreatScope', () => {
    expect(Object.values(ThreatScope)).toContain('COUNTRY');
  });

  it('limits InfoHorizon to short and long lived', () => {
    expect(Object.values(InfoHorizon)).toEqual(['SHORT_LIVED', 'LONG_LIVED']);
  });
});
