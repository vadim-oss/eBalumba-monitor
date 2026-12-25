import { absoluteForecastFromMinutes } from './forecast-from-minutes';

describe('absoluteForecastFromMinutes', () => {
  const publishedAt = new Date('2026-09-19T10:00:00.000Z');

  it('converts relative minutes against publishedAt', () => {
    expect(absoluteForecastFromMinutes(publishedAt, 120, 180)).toEqual({
      forecastFrom: new Date('2026-09-19T12:00:00.000Z'),
      forecastTo: new Date('2026-09-19T13:00:00.000Z'),
    });
  });

  it('keeps missing bounds null', () => {
    expect(absoluteForecastFromMinutes(publishedAt, 90, null)).toEqual({
      forecastFrom: new Date('2026-09-19T11:30:00.000Z'),
      forecastTo: null,
    });
    expect(absoluteForecastFromMinutes(publishedAt, null, null)).toEqual({
      forecastFrom: null,
      forecastTo: null,
    });
  });

  it('does not invent dates when publishedAt is missing', () => {
    expect(absoluteForecastFromMinutes(null, 120, 180)).toEqual({
      forecastFrom: null,
      forecastTo: null,
    });
  });
});
