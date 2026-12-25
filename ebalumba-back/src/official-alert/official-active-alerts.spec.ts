import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import {
  aggregateActiveAlerts,
  aggregateOfficialAlertLevel,
  applyOfficialAlertChange,
  normalizeStoredActiveAlerts,
  removeActiveAlertItemsOfType,
  toOfficialAlertType,
  upsertActiveAlertItem,
} from './official-active-alerts';
import { OfficialAlertLevelNormalizer } from './official-alert-level';
import {
  OfficialActiveAlertItem,
  OfficialAlertChange,
} from './official-region-alert.interface';

function item(
  type: OfficialAlertType,
  alertLevel: OfficialAlertLevel,
  overrides: Partial<OfficialActiveAlertItem> = {},
): OfficialActiveAlertItem {
  return {
    type,
    alertLevel,
    lastUpdate: null,
    ...overrides,
  };
}

describe('aggregateOfficialAlertLevel', () => {
  it('is null when there are no active alerts', () => {
    expect(aggregateOfficialAlertLevel([])).toBeNull();
  });

  it('is YELLOW only when every active alert is Yellow', () => {
    expect(
      aggregateOfficialAlertLevel([
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.YELLOW),
        item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW),
      ]),
    ).toBe(OfficialAlertLevel.YELLOW);
  });

  it('is RED when at least one active alert is Red', () => {
    expect(
      aggregateOfficialAlertLevel([
        item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW),
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED),
      ]),
    ).toBe(OfficialAlertLevel.RED);
  });
});

describe('aggregateActiveAlerts', () => {
  it('reports an inactive region for an empty list', () => {
    expect(aggregateActiveAlerts([])).toEqual({
      active: false,
      alertLevel: null,
      alertType: OfficialAlertType.UNKNOWN,
    });
  });

  it('keeps the existing type priority within one level', () => {
    expect(
      aggregateActiveAlerts([
        item(OfficialAlertType.INFO, OfficialAlertLevel.YELLOW),
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.YELLOW),
      ]),
    ).toEqual({
      active: true,
      alertLevel: OfficialAlertLevel.YELLOW,
      alertType: OfficialAlertType.SEVERE_WEATHER,
    });
  });

  // Type outranks level, so a Red low-priority alert must not hide a Yellow
  // high-priority one.
  it('keeps the highest-priority type even when another level is higher', () => {
    expect(
      aggregateActiveAlerts([
        item(OfficialAlertType.RADIATION, OfficialAlertLevel.YELLOW),
        item(OfficialAlertType.INFO, OfficialAlertLevel.RED),
      ]),
    ).toEqual({
      active: true,
      alertLevel: OfficialAlertLevel.RED,
      alertType: OfficialAlertType.RADIATION,
    });
  });

  it('reports the region aggregate level independently of the primary type', () => {
    expect(
      aggregateActiveAlerts([
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.YELLOW),
        item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW),
      ]).alertLevel,
    ).toBe(OfficialAlertLevel.YELLOW);
  });
});

describe('upsertActiveAlertItem', () => {
  it('appends an alert of a new type', () => {
    const result = upsertActiveAlertItem(
      [item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW)],
      item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED),
    );

    expect(result.map((entry) => entry.type)).toEqual([
      OfficialAlertType.FLOOD,
      OfficialAlertType.SEVERE_WEATHER,
    ]);
  });

  it('updates an existing type in place instead of duplicating it', () => {
    const result = upsertActiveAlertItem(
      [
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.YELLOW, {
          lastUpdate: '2026-09-05T19:00:00.000Z',
        }),
        item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW),
      ],
      item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED, {
        lastUpdate: '2026-09-05T19:59:18.900Z',
      }),
    );

    expect(result).toHaveLength(2);
    // Position preserved so the persisted JSONB does not reorder.
    expect(result[0].type).toBe(OfficialAlertType.SEVERE_WEATHER);
    expect(result[0].alertLevel).toBe(OfficialAlertLevel.RED);
    expect(result[0].lastUpdate).toBe('2026-09-05T19:59:18.900Z');
  });
});

describe('removeActiveAlertItemsOfType', () => {
  it('removes only the given type', () => {
    const result = removeActiveAlertItemsOfType(
      [
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED),
        item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW),
      ],
      OfficialAlertType.SEVERE_WEATHER,
    );

    expect(result.map((entry) => entry.type)).toEqual([
      OfficialAlertType.FLOOD,
    ]);
  });
});

describe('applyOfficialAlertChange', () => {
  const occurredAt = new Date('2026-09-05T20:00:00.000Z');

  it('activates a new type with the change level and timestamp', () => {
    expect(
      applyOfficialAlertChange([], {
        regionCode: 'LAKESHIRE',
        alertType: OfficialAlertType.SEVERE_WEATHER,
        level: OfficialAlertLevel.RED,
        active: true,
        occurredAt,
      }),
    ).toEqual([
      {
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.RED,
        lastUpdate: occurredAt.toISOString(),
      },
    ]);
  });

  it('keeps the list untouched when the type is already active at that level', () => {
    const current = [
      item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW, {
        lastUpdate: '2026-09-05T19:00:00.000Z',
      }),
    ];
    const result = applyOfficialAlertChange(current, {
      regionCode: 'EASTMARCH',
      alertType: OfficialAlertType.FLOOD,
      level: OfficialAlertLevel.YELLOW,
      active: true,
      occurredAt,
    });

    expect(result).toBe(current);
  });

  it('downgrades the level in place', () => {
    const result = applyOfficialAlertChange(
      [item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED)],
      {
        regionCode: 'LAKESHIRE',
        alertType: OfficialAlertType.SEVERE_WEATHER,
        level: OfficialAlertLevel.YELLOW,
        active: true,
        occurredAt,
      },
    );

    expect(result).toEqual([
      {
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.YELLOW,
        lastUpdate: occurredAt.toISOString(),
      },
    ]);
  });

  it('keeps the list untouched when clearing a type that is not active', () => {
    const current = [item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW)];
    const result = applyOfficialAlertChange(current, {
      regionCode: 'EASTMARCH',
      alertType: OfficialAlertType.SEVERE_WEATHER,
      level: null,
      active: false,
      occurredAt,
    });

    expect(result).toBe(current);
  });

  it('removes only the cleared type', () => {
    const result = applyOfficialAlertChange(
      [
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED),
        item(OfficialAlertType.FLOOD, OfficialAlertLevel.YELLOW),
      ],
      {
        regionCode: 'LAKESHIRE',
        alertType: OfficialAlertType.SEVERE_WEATHER,
        level: null,
        active: false,
        occurredAt,
      },
    );

    expect(result.map((entry) => entry.type)).toEqual([
      OfficialAlertType.FLOOD,
    ]);
  });

  describe('delivery order', () => {
    const storedAt = '2026-09-05T20:00:00.000Z';
    const current = [
      item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED, {
        lastUpdate: storedAt,
      }),
    ];
    const lateChange = (overrides: Partial<OfficialAlertChange>) => ({
      regionCode: 'LAKESHIRE',
      alertType: OfficialAlertType.SEVERE_WEATHER,
      level: OfficialAlertLevel.YELLOW,
      active: true,
      occurredAt: new Date('2026-09-05T19:59:59.000Z'),
      ...overrides,
    });

    it('ignores a level change that occurred before the stored update', () => {
      expect(applyOfficialAlertChange(current, lateChange({}))).toBe(current);
    });

    it('ignores a clear that occurred before the stored update', () => {
      expect(
        applyOfficialAlertChange(
          current,
          lateChange({ active: false, level: null }),
        ),
      ).toBe(current);
    });

    it('applies a change that occurred after the stored update', () => {
      const result = applyOfficialAlertChange(
        current,
        lateChange({ occurredAt: new Date('2026-09-05T20:00:01.000Z') }),
      );

      expect(result[0].alertLevel).toBe(OfficialAlertLevel.YELLOW);
      expect(result[0].lastUpdate).toBe('2026-09-05T20:00:01.000Z');
    });

    it('applies a change that occurred at exactly the stored time', () => {
      const result = applyOfficialAlertChange(
        current,
        lateChange({ occurredAt: new Date(storedAt) }),
      );

      expect(result[0].alertLevel).toBe(OfficialAlertLevel.YELLOW);
    });

    it('applies a change to a type whose stored item has no timestamp', () => {
      const untimed = [
        item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED),
      ];

      expect(
        applyOfficialAlertChange(untimed, lateChange({}))[0],
      ).toMatchObject({ alertLevel: OfficialAlertLevel.YELLOW });
    });
  });
});

describe('toOfficialAlertType', () => {
  it('maps known values case-insensitively and everything else to UNKNOWN', () => {
    expect(toOfficialAlertType('flood')).toBe(OfficialAlertType.FLOOD);
    expect(toOfficialAlertType('SEVERE_WEATHER')).toBe(
      OfficialAlertType.SEVERE_WEATHER,
    );
    expect(toOfficialAlertType('volcano')).toBe(OfficialAlertType.UNKNOWN);
    expect(toOfficialAlertType(undefined)).toBe(OfficialAlertType.UNKNOWN);
  });
});

describe('normalizeStoredActiveAlerts', () => {
  const levels = new OfficialAlertLevelNormalizer();

  it('normalizes the stored level and drops properties outside the item shape', () => {
    const stored = [
      {
        regionCode: 'LAKESHIRE',
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: 'Yellow',
        lastUpdate: '2026-04-04T16:45:00Z',
      },
    ] as unknown as OfficialActiveAlertItem[];

    expect(normalizeStoredActiveAlerts(stored, levels)).toEqual([
      {
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.YELLOW,
        lastUpdate: '2026-04-04T16:45:00Z',
      },
    ]);
  });

  it('drops entries without a usable level', () => {
    const stored = [
      { type: OfficialAlertType.FLOOD, alertLevel: '', lastUpdate: null },
    ] as unknown as OfficialActiveAlertItem[];

    expect(normalizeStoredActiveAlerts(stored, levels)).toEqual([]);
  });

  it('returns an empty list for null/empty input', () => {
    expect(normalizeStoredActiveAlerts(null, levels)).toEqual([]);
    expect(normalizeStoredActiveAlerts(undefined, levels)).toEqual([]);
    expect(normalizeStoredActiveAlerts([], levels)).toEqual([]);
  });
});
