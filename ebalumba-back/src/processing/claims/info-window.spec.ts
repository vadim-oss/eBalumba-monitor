import { normalizeMessageText } from '../nodes/normalize-message.node';
import { parseInfoWindow } from './info-window';

const PUBLISHED = new Date('2026-09-03T11:02:00.000Z');

function windowOf(text: string, publishedAt: Date | null = PUBLISHED) {
  return parseInfoWindow(
    normalizeMessageText(text).normalizedText,
    publishedAt,
  );
}

describe('parseInfoWindow', () => {
  it.each([
    ['for the next 6 hours', 360],
    ['for the next 30 minutes', 30],
    ['over the next 2 hrs', 120],
    ['within the next 45 min', 45],
    ['for the next 2 days', 2_880],
    ['for the next hour', 60],
    ['for the next 1 hour', 60],
  ])('reads a duration: "%s" -> 0..%i', (phrase, latestMinutes) => {
    expect(
      windowOf(`Weather service issued an advisory for Lakeshire ${phrase}`),
    ).toEqual({ earliestMinutes: 0, latestMinutes });
  });

  it.each([
    ['until 18:00', '2026-09-03T11:02:00.000Z', 418],
    ['till 9:30', '2026-09-03T11:02:00.000Z', 1_348],
    ['until 11:02', '2026-09-03T11:02:00.000Z', 1_440],
    ['until 00:15', '2026-09-03T23:50:00.000Z', 25],
  ])(
    'reads a clock time as the next such UTC time: "%s" at %s -> 0..%i',
    (phrase, publishedAt, latestMinutes) => {
      expect(
        windowOf(
          `Flood advisory for Eastmarch ${phrase}`,
          new Date(publishedAt),
        ),
      ).toEqual({ earliestMinutes: 0, latestMinutes });
    },
  );

  it.each([
    ['through tonight', '2026-09-03T17:12:00.000Z', 768],
    ['through tonight', '2026-09-04T02:00:00.000Z', 240],
    ['through this evening', '2026-09-03T17:12:00.000Z', 408],
    ['through tomorrow morning', '2026-09-03T17:12:00.000Z', 1_128],
    ['until tomorrow morning', '2026-09-03T00:30:00.000Z', 2_130],
  ])(
    'reads a named period: "%s" at %s -> 0..%i',
    (phrase, publishedAt, latestMinutes) => {
      expect(
        windowOf(
          `Weather advisory for Highmoor ${phrase}`,
          new Date(publishedAt),
        ),
      ).toEqual({ earliestMinutes: 0, latestMinutes });
    },
  );

  it.each([
    ['no window at all', 'Weather service issued an advisory for Lakeshire'],
    ['a plural unit without a number', 'Advisory for the next hours'],
    ['a bare "tonight"', 'Severe weather expected in Arcadia tonight'],
    ['a delay, not a window', 'Storm may reach Lakeshire in 2 hours'],
    ['an impossible clock time', 'Advisory for Lakeshire until 25:00'],
    ['a window longer than a week', 'Advisory for the next 30 days'],
    [
      'two windows that disagree',
      'Advisory for Lakeshire for the next 6 hours, Eastmarch for the next 2 hours',
    ],
  ])('returns null for %s', (_case, text) => {
    expect(windowOf(text)).toBeNull();
  });

  it('accepts the same window stated twice', () => {
    expect(
      windowOf(
        'Advisory for Lakeshire for the next 6 hours; Eastmarch also for the next 6 hours',
      ),
    ).toEqual({ earliestMinutes: 0, latestMinutes: 360 });
  });

  it('needs the publication time for clock times and named periods only', () => {
    expect(windowOf('Advisory until 18:00', null)).toBeNull();
    expect(windowOf('Advisory through tonight', null)).toBeNull();
    expect(windowOf('Advisory for the next 6 hours', null)).toEqual({
      earliestMinutes: 0,
      latestMinutes: 360,
    });
  });
});
