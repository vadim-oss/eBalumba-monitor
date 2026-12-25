import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import {
  demoEventsOutsideLoop,
  demoTimelineStateAt,
  parseDemoOfficialAlertTimeline,
  secondsUntilNextDemoBoundary,
} from './demo-official-alert-timeline';

const AT = new Date('2026-10-06T12:00:00.000Z');
const LOOP_SEC = 600;

const timeline = parseDemoOfficialAlertTimeline({
  events: [
    {
      atSec: 360,
      regionCode: 'LAKESHIRE',
      alertType: 'SEVERE_WEATHER',
      active: false,
    },
    {
      atSec: 0,
      regionCode: 'LAKESHIRE',
      alertType: 'SEVERE_WEATHER',
      level: 'RED',
      active: true,
    },
    {
      atSec: 240,
      regionCode: 'LAKESHIRE',
      alertType: 'SEVERE_WEATHER',
      level: 'YELLOW',
      active: true,
    },
    {
      atSec: 0,
      regionCode: 'EASTMARCH',
      alertType: 'FLOOD',
      level: 'YELLOW',
      active: true,
    },
    {
      atSec: 120,
      regionCode: 'NORTHFIELD',
      alertType: 'WILDFIRE',
      level: 'RED',
      active: true,
    },
  ],
});

function stateOf(offsetSec: number) {
  return Object.fromEntries(
    demoTimelineStateAt(timeline, offsetSec, AT).map((change) => [
      `${change.regionCode}|${change.alertType}`,
      change.active ? change.level : 'off',
    ]),
  );
}

describe('demo official alert timeline', () => {
  it('sorts events by offset', () => {
    expect(timeline.events.map((event) => event.atSec)).toEqual([
      0, 0, 120, 240, 360,
    ]);
  });

  it('starts with Lakeshire RED and Eastmarch YELLOW; later tracks are off', () => {
    expect(stateOf(0)).toEqual({
      'LAKESHIRE|SEVERE_WEATHER': OfficialAlertLevel.RED,
      'EASTMARCH|FLOOD': OfficialAlertLevel.YELLOW,
      'NORTHFIELD|WILDFIRE': 'off',
    });
  });

  it('downgrades Lakeshire to YELLOW after four minutes and clears it after six', () => {
    expect(stateOf(239)['LAKESHIRE|SEVERE_WEATHER']).toBe(
      OfficialAlertLevel.RED,
    );
    expect(stateOf(240)['LAKESHIRE|SEVERE_WEATHER']).toBe(
      OfficialAlertLevel.YELLOW,
    );
    expect(stateOf(360)['LAKESHIRE|SEVERE_WEATHER']).toBe('off');
    expect(stateOf(599)['LAKESHIRE|SEVERE_WEATHER']).toBe('off');
  });

  it('keeps a permanent track active for the whole loop', () => {
    for (const offset of [0, 240, 360, 599]) {
      expect(stateOf(offset)['EASTMARCH|FLOOD']).toBe(
        OfficialAlertLevel.YELLOW,
      );
    }
  });

  it('stamps every change with the given time and clears the level when off', () => {
    const changes = demoTimelineStateAt(timeline, 400, AT);
    expect(changes.every((change) => change.occurredAt === AT)).toBe(true);
    expect(
      changes.find(
        (change) => change.alertType === OfficialAlertType.SEVERE_WEATHER,
      ),
    ).toEqual({
      regionCode: 'LAKESHIRE',
      alertType: OfficialAlertType.SEVERE_WEATHER,
      level: null,
      active: false,
      occurredAt: AT,
    });
  });

  it('schedules the next tick at the next event offset or the loop restart', () => {
    expect(secondsUntilNextDemoBoundary(timeline, 0, LOOP_SEC)).toBe(120);
    expect(secondsUntilNextDemoBoundary(timeline, 130.5, LOOP_SEC)).toBe(109.5);
    expect(secondsUntilNextDemoBoundary(timeline, 360, LOOP_SEC)).toBe(240);
    expect(secondsUntilNextDemoBoundary(timeline, 0, 200)).toBe(120);
    expect(secondsUntilNextDemoBoundary(timeline, 150, 200)).toBe(50);
  });

  it('reports events that fall outside a shorter loop', () => {
    expect(
      demoEventsOutsideLoop(timeline, 300).map((event) => event.atSec),
    ).toEqual([360]);
    expect(demoEventsOutsideLoop(timeline, LOOP_SEC)).toEqual([]);
  });

  it('rejects an active event without a level and unknown alert types', () => {
    expect(() =>
      parseDemoOfficialAlertTimeline({
        events: [
          {
            atSec: 0,
            regionCode: 'LAKESHIRE',
            alertType: 'FLOOD',
            active: true,
          },
        ],
      }),
    ).toThrow(/level is required/);
    expect(() =>
      parseDemoOfficialAlertTimeline({
        events: [
          {
            atSec: 0,
            regionCode: 'LAKESHIRE',
            alertType: 'VOLCANO',
            level: 'RED',
            active: true,
          },
        ],
      }),
    ).toThrow(/Invalid demo official alert timeline/);
  });

  it('parses the seeded demo timeline file', () => {
    const file = resolve(__dirname, '../../../seeds/official-alerts.demo.json');
    const seeded = parseDemoOfficialAlertTimeline(
      JSON.parse(readFileSync(file, 'utf8')) as unknown,
    );
    const at = (offset: number) =>
      Object.fromEntries(
        demoTimelineStateAt(seeded, offset, AT).map((change) => [
          `${change.regionCode}|${change.alertType}`,
          change.active ? change.level : 'off',
        ]),
      );

    expect(at(0)).toEqual({
      'LAKESHIRE|SEVERE_WEATHER': OfficialAlertLevel.RED,
      'EASTMARCH|FLOOD': OfficialAlertLevel.YELLOW,
    });
    expect(at(300)['LAKESHIRE|SEVERE_WEATHER']).toBe(OfficialAlertLevel.YELLOW);
    expect(at(500)).toEqual({
      'LAKESHIRE|SEVERE_WEATHER': 'off',
      'EASTMARCH|FLOOD': OfficialAlertLevel.YELLOW,
    });
  });
});
