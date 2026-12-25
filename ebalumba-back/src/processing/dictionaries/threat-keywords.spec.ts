import { extractThreatMentions } from './threat-keywords';
import { extractThreatDeterministically } from '../testing/extract-threat';
import {
  SeedOrigin,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatScope,
  ThreatType,
} from '../../common/enums';
import { compileThreatDetectionSnapshot } from '../../threat/detection/threat-detection-rule-compiler';
import { loadThreatDetectionRuleSeeds } from '../../threat/detection/threat-detection-rule.loader';

const namedSystemSnapshot = compileThreatDetectionSnapshot([
  ...loadThreatDetectionRuleSeeds(),
  {
    expression: 'storm ada',
    matchType: ThreatDetectionMatchType.EXACT,
    kind: SignalKind.THREAT,
    threatType: ThreatType.STORM_LIGHTNING,
    action: ThreatAction.START,
    mentionedModels: ['Storm Ada'],
    priority: 0,
    specificity: 25,
    source: SeedOrigin.SEED,
  },
  {
    expression: 'buoy b-12 alarm',
    matchType: ThreatDetectionMatchType.EXACT,
    kind: SignalKind.INFO,
    threatType: ThreatType.FLOOD_COASTAL,
    action: ThreatAction.UNKNOWN,
    scopeHint: ThreatScope.COUNTRY,
    mentionedModels: ['Buoy B-12'],
    priority: 0,
    specificity: 6,
    source: SeedOrigin.SEED,
  },
]);

describe('extractThreatDeterministically', () => {
  it('maps high winds to STORM_WIND start', () => {
    const result = extractThreatDeterministically('high winds toward bayside');
    expect(result?.threatType).toBe(ThreatType.STORM_WIND);
    expect(result?.kind).toBe(SignalKind.THREAT);
    expect(result?.action).toBe(ThreatAction.START);
  });

  it('maps tornado phrases to STORM_TORNADO', () => {
    expect(
      extractThreatDeterministically('tornado toward port aldin')?.threatType,
    ).toBe(ThreatType.STORM_TORNADO);
    expect(
      extractThreatDeterministically('twister heading north')?.threatType,
    ).toBe(ThreatType.STORM_TORNADO);
    expect(
      extractThreatDeterministically('tornadoes toward port aldin')?.threatType,
    ).toBe(ThreatType.STORM_TORNADO);
    expect(
      extractThreatDeterministically('funnel cloud heading north')?.threatType,
    ).toBe(ThreatType.STORM_TORNADO);
    expect(
      extractThreatDeterministically('tornado over arcadia city')?.threatType,
    ).toBe(ThreatType.STORM_TORNADO);
    expect(
      extractThreatDeterministically('severe weather: tornado inbound')
        ?.threatType,
    ).toBe(ThreatType.STORM_TORNADO);
  });

  it('maps wildfire phrases to WILDFIRE', () => {
    expect(
      extractThreatDeterministically('forest fire spreading toward eastmarch')
        ?.threatType,
    ).toBe(ThreatType.WILDFIRE);
    expect(
      extractThreatDeterministically('brush fire near the highway')?.threatType,
    ).toBe(ThreatType.WILDFIRE);
  });

  it('maps a generic flood to FLOOD', () => {
    expect(
      extractThreatDeterministically('flood toward port aldin')?.threatType,
    ).toBe(ThreatType.FLOOD);
  });

  it('maps flash flood phrases to FLOOD_FLASH', () => {
    expect(
      extractThreatDeterministically('flash flood toward port aldin')
        ?.threatType,
    ).toBe(ThreatType.FLOOD_FLASH);
    expect(
      extractThreatDeterministically('flash flooding toward port aldin')
        ?.threatType,
    ).toBe(ThreatType.FLOOD_FLASH);
    expect(
      extractThreatDeterministically('flash floods in arcadia city')
        ?.threatType,
    ).toBe(ThreatType.FLOOD_FLASH);
    expect(
      extractThreatDeterministically('flash flood reported')?.threatType,
    ).toBe(ThreatType.FLOOD_FLASH);
  });

  it('maps coastal flooding to FLOOD_COASTAL', () => {
    expect(
      extractThreatDeterministically('coastal flooding in bayside')?.threatType,
    ).toBe(ThreatType.FLOOD_COASTAL);
    expect(
      extractThreatDeterministically('tidal flooding toward port aldin')
        ?.threatType,
    ).toBe(ThreatType.FLOOD_COASTAL);
  });

  it('maps river flooding to FLOOD_RIVER', () => {
    expect(
      extractThreatDeterministically('river flooding toward port aldin')
        ?.threatType,
    ).toBe(ThreatType.FLOOD_RIVER);
    expect(extractThreatDeterministically('river flood')?.threatType).toBe(
      ThreatType.FLOOD_RIVER,
    );
    expect(
      extractThreatDeterministically('flood crest heading south')?.threatType,
    ).toBe(ThreatType.FLOOD_RIVER);
  });

  it('maps a storm surge to FLOOD_SURGE', () => {
    expect(
      extractThreatDeterministically('storm surge toward port aldin')
        ?.threatType,
    ).toBe(ThreatType.FLOOD_SURGE);
  });

  it('prefers the more specific flood type when two are listed together', () => {
    expect(
      extractThreatDeterministically('river flooding, flash flood')?.threatType,
    ).toBe(ThreatType.FLOOD_FLASH);
  });

  it('maps a weather advisory to SignalKind.INFO without a threat type', () => {
    const result = extractThreatDeterministically(
      'weather service issued an advisory',
    );
    expect(result?.kind).toBe(SignalKind.INFO);
    expect(result?.threatType).toBeNull();
  });

  it('maps a named sensor alarm to typed INFO without creating a threat class', () => {
    const result = extractThreatDeterministically(
      'buoy b-12 alarm',
      namedSystemSnapshot,
    );
    expect(result?.kind).toBe(SignalKind.INFO);
    expect(result?.threatType).toBe(ThreatType.FLOOD_COASTAL);
    const mention = extractThreatMentions(
      'reported buoy b-12 alarm',
      namedSystemSnapshot,
    )[0];
    expect(mention?.mentionedModels).toEqual(['Buoy B-12']);
    expect(mention?.scopeHint).toBe(ThreatScope.COUNTRY);
  });

  it('keeps coastal flooding as a threat even if the sensor alarm is mentioned', () => {
    const result = extractThreatDeterministically(
      'buoy b-12 alarm reports coastal flooding',
      namedSystemSnapshot,
    );
    expect(result?.kind).toBe(SignalKind.THREAT);
    expect(result?.threatType).toBe(ThreatType.FLOOD_COASTAL);
  });

  it('maps all-clear phrases to END', () => {
    const result = extractThreatDeterministically('all clear for high winds');
    expect(result?.action).toBe(ThreatAction.END);
    expect(result?.threatType).toBe(ThreatType.STORM_WIND);
    expect(extractThreatDeterministically('contained')?.action).toBe(
      ThreatAction.END,
    );
    expect(extractThreatDeterministically('threat has passed')?.action).toBe(
      ThreatAction.END,
    );
  });

  it.each([
    ['high winds all clear', ThreatType.STORM_WIND],
    ['flash flood warning cancelled', ThreatType.FLOOD_FLASH],
    ['high winds cleared in port aldin', ThreatType.STORM_WIND],
    ['flash flooding no longer a threat', ThreatType.FLOOD_FLASH],
  ])(
    'maps the all-clear of a named threat %j to END of its type',
    (text, type) => {
      const result = extractThreatDeterministically(text);
      expect(result?.action).toBe(ThreatAction.END);
      expect(result?.threatType).toBe(type);
    },
  );

  it.each([
    'alert lifted',
    'official alert lifted',
    'red alert lifted, yellow alert still in effect. stay safe!',
    'alerts lifted',
    'official alerts lifted',
  ])('gives no END for the general alert all-clear %j', (text) => {
    expect(extractThreatDeterministically(text)).toBeNull();
  });

  it('keeps a bare all-clear word as END', () => {
    expect(extractThreatDeterministically('lifted')?.action).toBe(
      ThreatAction.END,
    );
  });

  it('returns null for unrelated text', () => {
    expect(extractThreatDeterministically('good morning')).toBeNull();
  });
});

describe('extractThreatMentions', () => {
  it('keeps both wind and flood mentions instead of last-write-wins', () => {
    const mentions = extractThreatMentions(
      'high winds toward port aldin, flood toward bayside',
    );
    expect(mentions.map((item) => item.threatType)).toEqual([
      ThreatType.STORM_WIND,
      ThreatType.FLOOD,
    ]);
  });

  it('merges a flash flood with the adjacent generic flooding mention', () => {
    const mentions = extractThreatMentions(
      'flash flood, flooding in port aldin',
    );
    expect(mentions.map((item) => item.threatType)).toEqual([
      ThreatType.FLOOD_FLASH,
    ]);
  });

  it('merges river flooding with the adjacent generic floodwaters mention', () => {
    expect(
      extractThreatMentions(
        'river flooding, floodwaters toward port aldin',
      ).map((item) => item.threatType),
    ).toEqual([ThreatType.FLOOD_RIVER]);
  });

  it('merges coastal flooding with the adjacent generic flooding', () => {
    expect(
      extractThreatMentions('flooding: coastal flood toward bayside').map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.FLOOD_COASTAL]);
  });

  it('keeps a tornado inside a severe-weather mention as a single storm mention', () => {
    expect(
      extractThreatMentions('severe weather: tornado toward port aldin').map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.STORM_TORNADO]);
  });

  it('maps tornadoes next to a storm word to a single tornado mention', () => {
    expect(
      extractThreatMentions('tornadoes, storms heading to highcrag').map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.STORM_TORNADO]);
  });

  it('does not merge genuinely different threats', () => {
    expect(
      extractThreatMentions('high winds and flooding in port aldin').map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.STORM_WIND, ThreatType.FLOOD]);
  });

  it('maps lightning phrases and named storms to STORM_LIGHTNING with mentionedModels', () => {
    expect(
      extractThreatDeterministically(
        'storm ada over port aldin',
        namedSystemSnapshot,
      )?.threatType,
    ).toBe(ThreatType.STORM_LIGHTNING);
    expect(
      extractThreatMentions('storm ada over port aldin', namedSystemSnapshot)[0]
        ?.mentionedModels,
    ).toEqual(['Storm Ada']);
    expect(
      extractThreatDeterministically('lightning over port aldin')?.threatType,
    ).toBe(ThreatType.STORM_LIGHTNING);
    expect(
      extractThreatDeterministically('lightning strikes heading north')
        ?.threatType,
    ).toBe(ThreatType.STORM_LIGHTNING);
    expect(
      extractThreatDeterministically('dry thunder near port aldin')?.threatType,
    ).toBe(ThreatType.STORM_LIGHTNING);
  });

  it('keeps generic wind as STORM_WIND', () => {
    expect(
      extractThreatDeterministically('high winds near port aldin')?.threatType,
    ).toBe(ThreatType.STORM_WIND);
    expect(
      extractThreatDeterministically('gale toward port aldin')?.threatType,
    ).toBe(ThreatType.STORM_WIND);
  });

  it('maps explicit hail wording to STORM_HAIL', () => {
    expect(
      extractThreatDeterministically('large hail over port aldin')?.threatType,
    ).toBe(ThreatType.STORM_HAIL);
    expect(
      extractThreatDeterministically('hailstorm toward bayside')?.threatType,
    ).toBe(ThreatType.STORM_HAIL);
  });
});
