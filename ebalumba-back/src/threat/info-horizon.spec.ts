import { InfoHorizon } from '../common/enums';
import {
  INFO_LONG_LIVED_TTL_MINUTES,
  INFO_SHORT_LIVED_TTL_MINUTES,
  infoExpiresAt,
  infoHorizonTtlMinutes,
} from './info-horizon';
import { isEvidenceTtlExpired } from './evidence-time';

describe('infoHorizon TTL', () => {
  it('expires SHORT_LIVED INFO 60 minutes after publishedAt', () => {
    const publishedAt = new Date('2026-01-01T00:00:00.000Z');
    expect(infoHorizonTtlMinutes(InfoHorizon.SHORT_LIVED)).toBe(
      INFO_SHORT_LIVED_TTL_MINUTES,
    );
    expect(infoExpiresAt(publishedAt, InfoHorizon.SHORT_LIVED)).toEqual(
      new Date('2026-01-01T01:00:00.000Z'),
    );
    expect(
      isEvidenceTtlExpired(
        publishedAt,
        60,
        new Date('2026-01-01T00:59:00.000Z'),
      ),
    ).toBe(false);
    expect(
      isEvidenceTtlExpired(
        publishedAt,
        60,
        new Date('2026-01-01T01:00:00.000Z'),
      ),
    ).toBe(true);
  });

  it('expires LONG_LIVED INFO 24 hours after publishedAt', () => {
    const publishedAt = new Date('2026-01-01T00:00:00.000Z');
    expect(infoHorizonTtlMinutes(InfoHorizon.LONG_LIVED)).toBe(
      INFO_LONG_LIVED_TTL_MINUTES,
    );
    expect(infoExpiresAt(publishedAt, InfoHorizon.LONG_LIVED)).toEqual(
      new Date('2026-01-02T00:00:00.000Z'),
    );
  });
});
