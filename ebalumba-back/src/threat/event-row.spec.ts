import {
  InfoEventStatus,
  InfoHorizon,
  ThreatEndReason,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import {
  EventRowError,
  parseReturningRows,
  queryReturningRows,
  toInfoEvent,
  toThreatEvent,
} from './event-row';

const validRow = {
  id: 'event-1',
  threatType: ThreatType.STORM_WIND,
  status: ThreatStatus.STALE,
  scopeType: ThreatScope.COMMUNITY,
  countryId: null,
  stateId: 'state-1',
  communityId: 'community-1',
  confidence: 0.8,
  startedAt: new Date('2026-01-01T00:00:00.000Z'),
  lastEvidenceAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:01:00.000Z'),
  endedAt: null,
  version: 2,
  ttlMinutes: 1,
  movementDirection: null,
  endReason: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('queryReturningRows', () => {
  it('uses TypeORM UPDATE tuple [rows, affectedCount]', () => {
    expect(queryReturningRows([[validRow], 1])).toEqual([validRow]);
    expect(queryReturningRows([[], 0])).toEqual([]);
    expect(
      queryReturningRows([[validRow, { ...validRow, id: 'event-2' }], 2]),
    ).toHaveLength(2);
  });

  it('keeps a plain rows array for tests and other drivers', () => {
    expect(queryReturningRows([validRow])).toEqual([validRow]);
    expect(queryReturningRows([])).toEqual([]);
  });

  it('does not treat affectedCount as a row', () => {
    expect(queryReturningRows([[], 0])).not.toContain(0);
  });
});

describe('toThreatEvent', () => {
  it('maps a valid returned row', () => {
    expect(toThreatEvent(validRow)).toEqual(
      expect.objectContaining({
        id: 'event-1',
        threatType: ThreatType.STORM_WIND,
        status: ThreatStatus.STALE,
        countryId: null,
        version: 2,
        endReason: null,
      }),
    );
  });

  it('maps COUNTRY countryId from camel or snake case', () => {
    expect(
      toThreatEvent({
        ...validRow,
        scopeType: ThreatScope.COUNTRY,
        countryId: 'country-arcadia',
        stateId: null,
        communityId: null,
      }).countryId,
    ).toBe('country-arcadia');
    expect(
      toThreatEvent({
        ...validRow,
        countryId: undefined,
        country_id: 'country-arcadia',
      }).countryId,
    ).toBe('country-arcadia');
  });

  it('maps ThreatEndReason from camel or snake case', () => {
    expect(
      toThreatEvent({
        ...validRow,
        endReason: ThreatEndReason.OFFICIAL_ALL_CLEAR,
      }).endReason,
    ).toBe(ThreatEndReason.OFFICIAL_ALL_CLEAR);
    expect(
      toThreatEvent({
        ...validRow,
        endReason: undefined,
        end_reason: ThreatEndReason.EXPLICIT_SIGNAL,
      }).endReason,
    ).toBe(ThreatEndReason.EXPLICIT_SIGNAL);
    expect(
      toThreatEvent({
        ...validRow,
        endReason: ThreatEndReason.SOURCE_MESSAGE_EDITED,
      }).endReason,
    ).toBe(ThreatEndReason.SOURCE_MESSAGE_EDITED);
    expect(
      toThreatEvent({
        ...validRow,
        endReason: undefined,
        end_reason: ThreatEndReason.SOURCE_MESSAGE_DELETED,
      }).endReason,
    ).toBe(ThreatEndReason.SOURCE_MESSAGE_DELETED);
  });

  it('parses version from a numeric string', () => {
    expect(toThreatEvent({ ...validRow, version: '3' }).version).toBe(3);
  });

  it('rejects empty id, missing type/status, and version 0', () => {
    expect(() => toThreatEvent({ ...validRow, id: '' })).toThrow(EventRowError);
    expect(() => toThreatEvent({ ...validRow, id: '' })).toThrow(/empty_id/);
    expect(() => toThreatEvent({ ...validRow, threatType: undefined })).toThrow(
      /missing_threat_type/,
    );
    expect(() => toThreatEvent({ ...validRow, status: undefined })).toThrow(
      /missing_status/,
    );
    expect(() => toThreatEvent({ ...validRow, version: 0 })).toThrow(
      /invalid_version/,
    );
    expect(() => toThreatEvent({ ...validRow, version: undefined })).toThrow(
      /invalid_version/,
    );
    expect(() => toThreatEvent(0)).toThrow(/invalid_row/);
    expect(() => toThreatEvent([])).toThrow(/invalid_row/);
  });
});

describe('toThreatEvent strictness', () => {
  it.each([
    ['an unparsable date', { startedAt: 'not a date' }, /invalid_started_at/],
    ['a missing date', { createdAt: undefined }, /missing_created_at/],
    ['a missing confidence', { confidence: undefined }, /missing_confidence/],
    ['a non-numeric confidence', { confidence: 'high' }, /invalid_confidence/],
    ['an unknown scope type', { scopeType: 'PLANET' }, /missing_scope_type/],
    ['an unknown end reason', { endReason: 'BORED' }, /invalid_end_reason/],
    ['a non-string state id', { stateId: 42 }, /invalid_state_id/],
  ])('rejects %s instead of coercing it', (_, overrides, reason) => {
    expect(() => toThreatEvent({ ...validRow, ...overrides })).toThrow(reason);
  });

  it('keeps a null ended_at and parses a numeric string confidence', () => {
    const parsed = toThreatEvent({ ...validRow, confidence: '0.5' });
    expect(parsed.endedAt).toBeNull();
    expect(parsed.confidence).toBe(0.5);
  });
});

describe('toInfoEvent', () => {
  const infoRow = {
    id: 'info-1',
    status: InfoEventStatus.ACTIVE,
    scope_type: ThreatScope.STATE,
    countryId: 'arcadia',
    stateId: 'lakeshire',
    horizon: Object.values(InfoHorizon)[0],
    summary: null,
    lastEvidenceAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-01-01T06:00:00.000Z',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('maps a valid row from camel or snake case', () => {
    expect(toInfoEvent(infoRow)).toEqual(
      expect.objectContaining({
        id: 'info-1',
        scopeType: ThreatScope.STATE,
        summary: null,
        expiresAt: new Date('2026-01-01T06:00:00.000Z'),
      }),
    );
  });

  it('rejects a bad expiry instead of using epoch 0', () => {
    expect(() => toInfoEvent({ ...infoRow, expiresAt: 'soon' })).toThrow(
      /invalid_info_event_row:invalid_expires_at/,
    );
  });
});

describe('parseReturningRows', () => {
  it('skips and logs a row that does not parse', () => {
    const logger = { error: jest.fn() };

    const parsed = parseReturningRows(
      [[validRow, { ...validRow, status: 'LOST' }], 2],
      toThreatEvent,
      logger,
    );

    expect(parsed.map((event) => event.id)).toEqual(['event-1']);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('"event":"threat_event_row_invalid"'),
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('"reason":"missing_status"'),
    );
  });
});
