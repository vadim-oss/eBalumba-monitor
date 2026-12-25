import {
  evidenceObservedAt,
  isEvidenceTtlExpired,
  laterOf,
} from './evidence-time';

describe('evidence-time', () => {
  it('uses rawMessage.publishedAt when present', () => {
    const publishedAt = new Date('2026-01-01T00:00:00.000Z');
    expect(
      evidenceObservedAt(
        { rawMessage: { publishedAt } },
        new Date('2026-01-01T00:10:00.000Z'),
      ),
    ).toEqual(publishedAt);
  });

  it('falls back to now when publishedAt is missing', () => {
    const now = new Date('2026-01-01T00:10:00.000Z');
    expect(evidenceObservedAt({}, now)).toEqual(now);
  });

  it('treats evidence as expired at publishedAt plus TTL', () => {
    const publishedAt = new Date('2026-01-01T00:00:00.000Z');
    expect(
      isEvidenceTtlExpired(
        publishedAt,
        45,
        new Date('2026-01-01T00:45:00.000Z'),
      ),
    ).toBe(true);
    expect(
      isEvidenceTtlExpired(
        publishedAt,
        45,
        new Date('2026-01-01T00:44:59.000Z'),
      ),
    ).toBe(false);
  });

  it('keeps the later of two evidence timestamps', () => {
    const earlier = new Date('2026-01-01T00:00:00.000Z');
    const later = new Date('2026-01-01T00:00:40.000Z');
    expect(laterOf(earlier, later)).toEqual(later);
    expect(laterOf(later, earlier)).toEqual(later);
  });
});
