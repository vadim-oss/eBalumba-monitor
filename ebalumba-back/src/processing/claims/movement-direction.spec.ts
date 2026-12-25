import {
  LocationMentionRole,
  MovementDirection,
  RegionType,
  SignalKind,
} from '../../common/enums';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import { normalizeMessageText } from '../nodes/normalize-message.node';
import type { LocationMentionOccurrence } from './location-mentions';
import { LocationMentionRoleSource } from './location-mention-roles';
import {
  bearingToMovementDirection,
  extractMovementDirection,
  resolveClaimMovementDirection,
  type DirectionThreatSpan,
} from './movement-direction';

function extract(
  text: string,
  extra?: {
    target?: LocationMentionOccurrence | null;
    mentions?: LocationMentionOccurrence[];
    directionTargetMentions?: LocationMentionOccurrence[];
    targetCenter?: [number, number] | null;
    segmentThreats?: DirectionThreatSpan[];
    allowSharedDirectionAcrossTargets?: boolean;
  },
) {
  return extractMovementDirection({
    segmentText: normalizeMessageText(text).normalizedText,
    targetMention: extra?.target ?? null,
    segmentMentions: extra?.mentions ?? [],
    directionTargetMentions: extra?.directionTargetMentions,
    segmentThreats: extra?.segmentThreats,
    allowSharedDirectionAcrossTargets: extra?.allowSharedDirectionAcrossTargets,
    ...(extra && 'targetCenter' in extra
      ? { targetCenter: extra.targetCenter }
      : {}),
  });
}

function pathMention(input: {
  phrase: string;
  role: LocationMentionRole;
  start: number;
  center: [number, number];
  id?: string;
  resolved?: boolean;
}): LocationMentionOccurrence {
  const id = input.id ?? `community-${input.phrase}`;
  const hit = {
    origin: 'ALIAS',
    alias: { id: `alias-${id}`, phrase: input.phrase },
    region: {
      id,
      type: RegionType.COMMUNITY,
      name: input.phrase,
      parentId: 'state-1',
      center: { type: 'Point', coordinates: input.center },
    },
    community: { id, type: RegionType.COMMUNITY, parentId: 'state-1' },
    state: { id: 'state-1', type: RegionType.STATE },
    normalizedPhrase: input.phrase,
    firstToken: input.phrase.split(' ')[0],
  } as IndexedLocationPhrase;
  return {
    start: input.start,
    end: input.start + input.phrase.length,
    text: input.phrase,
    normalizedPhrase: input.phrase,
    resolvedHit: input.resolved === false ? null : hit,
    candidates: [hit],
    role: input.role,
    roleSource: LocationMentionRoleSource.PATH,
  };
}

function targetAt(haystack: string, phrase: string): LocationMentionOccurrence {
  const start = haystack.indexOf(phrase);
  return {
    start,
    end: start + phrase.length,
    text: phrase,
    normalizedPhrase: phrase,
    resolvedHit: null,
    candidates: [],
    role: LocationMentionRole.TARGET,
    roleSource: LocationMentionRoleSource.DEFAULT,
  };
}

function threatAt(
  haystack: string,
  phrase: string,
  kind: SignalKind = SignalKind.THREAT,
): DirectionThreatSpan {
  const start = haystack.indexOf(phrase);
  return { start, end: start + phrase.length, kind };
}

function pathAt(
  haystack: string,
  phrase: string,
  role: LocationMentionRole,
  center: [number, number],
  extra: { id?: string; resolved?: boolean } = {},
): LocationMentionOccurrence {
  return pathMention({
    phrase,
    role,
    start: haystack.indexOf(phrase),
    center,
    ...extra,
  });
}

describe('extractMovementDirection', () => {
  it.each([
    ['storm cell on a westward course', MovementDirection.WEST],
    ['storm cell on an eastbound course', MovementDirection.EAST],
    ['storm cell moving north', MovementDirection.NORTH],
    ['storm cell heading to the north', MovementDirection.NORTH],
    ['squall line tracking northeast', MovementDirection.NORTH_EAST],
    [
      'squall line moving in the direction of the south-west',
      MovementDirection.SOUTH_WEST,
    ],
  ])('reads course phrases from the dictionary: %s', (text, direction) => {
    expect(extract(text).direction).toBe(direction);
  });

  it('reads abbreviations only next to a course word', () => {
    expect(extract('storm cell moving ne').direction).toBe(
      MovementDirection.NORTH_EAST,
    );
    expect(extract('storm cell on a sw course').direction).toBe(
      MovementDirection.SOUTH_WEST,
    );
    expect(extract('storm cell ne').direction).toBeNull();
    expect(extract('storm cell ne').ambiguous).toBe(false);
  });

  it('inverts a from-the-side construction', () => {
    expect(extract('Storm approaching Riverton from the south').direction).toBe(
      MovementDirection.NORTH,
    );
    expect(extract('Hail out of the north toward Coldwater').direction).toBe(
      MovementDirection.SOUTH,
    );
  });

  it('does not treat "heading toward <place>" as a compass heading', () => {
    expect(extract('Storm heading toward Riverton').direction).toBeNull();
  });

  it('does not read a compass word that starts a longer place name', () => {
    const haystack = 'storm from north bank toward riverton';
    const northBank = targetAt(haystack, 'north bank');
    const riverton = targetAt(haystack, 'riverton');
    const result = extract(haystack, {
      target: riverton,
      mentions: [northBank, riverton],
      targetCenter: null,
    });
    expect(result).toEqual({ direction: null, ambiguous: false });
  });

  it('does not guess when explicit course and from-side disagree', () => {
    const result = extract('storm moving north from the north');
    expect(result.direction).toBeNull();
    expect(result.ambiguous).toBe(true);
  });

  it('computes heading from the last PATH VIA center to TARGET', () => {
    const haystack = 'storm through coldwater toward riverton';
    const via = pathAt(
      haystack,
      'coldwater',
      LocationMentionRole.VIA,
      [-25, 44],
    );
    const target = pathAt(
      haystack,
      'riverton',
      LocationMentionRole.TARGET,
      [-23, 44],
    );
    expect(
      extract(haystack, { target, mentions: [via, target] }).direction,
    ).toBe(MovementDirection.EAST);
  });

  it('does not use candidates[0] when ORIGIN/VIA has no resolvedHit', () => {
    const haystack = 'storm through millbrook toward riverton';
    const via = pathAt(
      haystack,
      'millbrook',
      LocationMentionRole.VIA,
      [-29, 44],
      { id: 'community-millbrook-west', resolved: false },
    );
    const target = pathAt(
      haystack,
      'riverton',
      LocationMentionRole.TARGET,
      [-23, 44],
    );
    expect(
      extract(haystack, { target, mentions: [via, target] }).direction,
    ).toBeNull();
  });

  it('uses the selected TARGET center instead of candidates[0]', () => {
    const haystack = 'storm through coldwater toward millbrook';
    const via = pathAt(
      haystack,
      'coldwater',
      LocationMentionRole.VIA,
      [-25, 44],
    );
    const west = pathAt(
      haystack,
      'millbrook',
      LocationMentionRole.TARGET,
      [-29, 44],
      { id: 'community-millbrook-west' },
    );
    const eastCenter: [number, number] = [-21, 44];
    const target: LocationMentionOccurrence = {
      ...west,
      resolvedHit: null,
      candidates: [
        west.candidates[0],
        {
          ...west.candidates[0],
          region: {
            ...west.candidates[0].region,
            id: 'community-millbrook-east',
            center: { type: 'Point', coordinates: eastCenter },
          },
        },
      ],
    };
    expect(
      extract(haystack, {
        target,
        mentions: [via, target],
        targetCenter: eastCenter,
      }).direction,
    ).toBe(MovementDirection.EAST);
  });

  it('binds interleaved courses to the nearest TARGET', () => {
    const haystack = normalizeMessageText(
      'Storm toward Riverton on a northbound course, hail toward Coldwater on an eastbound course',
    ).normalizedText;
    const riverton = targetAt(haystack, 'riverton');
    const coldwater = targetAt(haystack, 'coldwater');
    const mentions = [riverton, coldwater];
    expect(extract(haystack, { target: riverton, mentions }).direction).toBe(
      MovementDirection.NORTH,
    );
    expect(extract(haystack, { target: coldwater, mentions }).direction).toBe(
      MovementDirection.EAST,
    );
  });

  it('shares an exterior course across TARGETs only for a single-threat group', () => {
    const haystack = normalizeMessageText(
      'Tornadoes near Pinecrest, Elkhorn and Frostvale on a westward course',
    ).normalizedText;
    const mentions = ['pinecrest', 'elkhorn', 'frostvale'].map((phrase) =>
      targetAt(haystack, phrase),
    );
    const threats = [threatAt(haystack, 'tornadoes')];
    for (const target of mentions) {
      expect(
        extract(haystack, { target, mentions, segmentThreats: threats })
          .direction,
      ).toBe(MovementDirection.WEST);
    }
  });

  it('binds a prefix course only to the nearest first TARGET when several threats share a segment', () => {
    const haystack = normalizeMessageText(
      'Storm on a westward course toward Riverton, flood toward Coldwater',
    ).normalizedText;
    const riverton = targetAt(haystack, 'riverton');
    const coldwater = targetAt(haystack, 'coldwater');
    const extra = {
      mentions: [riverton, coldwater],
      segmentThreats: [
        threatAt(haystack, 'storm'),
        threatAt(haystack, 'flood'),
      ],
    };
    expect(extract(haystack, { ...extra, target: riverton }).direction).toBe(
      MovementDirection.WEST,
    );
    expect(
      extract(haystack, { ...extra, target: coldwater }).direction,
    ).toBeNull();
    expect(extract(haystack, { ...extra, target: coldwater }).ambiguous).toBe(
      false,
    );
  });

  it('binds a trailing course only to the nearest last TARGET when several threats share a segment', () => {
    const haystack = normalizeMessageText(
      'Storm toward Riverton, flood toward Coldwater on a northbound course',
    ).normalizedText;
    const riverton = targetAt(haystack, 'riverton');
    const coldwater = targetAt(haystack, 'coldwater');
    const extra = {
      mentions: [riverton, coldwater],
      segmentThreats: [
        threatAt(haystack, 'storm'),
        threatAt(haystack, 'flood'),
      ],
    };
    expect(
      extract(haystack, { ...extra, target: riverton }).direction,
    ).toBeNull();
    expect(extract(haystack, { ...extra, target: coldwater }).direction).toBe(
      MovementDirection.NORTH,
    );
  });

  it('treats an equal-distance TARGET binding as ambiguous', () => {
    const haystack = 'riverton westward course coldwater';
    const mentions = [
      targetAt(haystack, 'riverton'),
      targetAt(haystack, 'coldwater'),
    ];
    for (const target of mentions) {
      const result = extract(haystack, { target, mentions });
      expect(result.direction).toBeNull();
      expect(result.ambiguous).toBe(true);
    }
  });

  it('does not bind a trailing course to a parenthetical STATE dropped from claim targets', () => {
    const haystack = normalizeMessageText(
      'Storm Riverton (Northfield state) on a westward course',
    ).normalizedText;
    const riverton = targetAt(haystack, 'riverton');
    const state = targetAt(haystack, 'northfield state');
    expect(
      extract(haystack, {
        target: riverton,
        mentions: [riverton, state],
        directionTargetMentions: [riverton],
        segmentThreats: [threatAt(haystack, 'storm')],
      }).direction,
    ).toBe(MovementDirection.WEST);
  });
});

describe('resolveClaimMovementDirection', () => {
  it('does not let a deterministic prefix course override LLM direction of another claim', () => {
    const text = normalizeMessageText(
      'Storm on a westward course toward Riverton, flood toward Coldwater',
    ).normalizedText;
    const riverton = targetAt(text, 'riverton');
    const coldwater = targetAt(text, 'coldwater');
    const mentions = [riverton, coldwater];
    const threatMentions = [threatAt(text, 'storm'), threatAt(text, 'flood')];
    expect(
      resolveClaimMovementDirection({
        text,
        targetMention: riverton,
        mentions,
        threatMentions,
        llmDirection: null,
      }),
    ).toBe(MovementDirection.WEST);
    expect(
      resolveClaimMovementDirection({
        text,
        targetMention: coldwater,
        mentions,
        threatMentions,
        llmDirection: MovementDirection.SOUTH,
      }),
    ).toBe(MovementDirection.SOUTH);
  });

  it('does not let a deterministic trailing course override LLM direction of an earlier claim', () => {
    const text = normalizeMessageText(
      'Storm toward Riverton, flood toward Coldwater on a northbound course',
    ).normalizedText;
    const riverton = targetAt(text, 'riverton');
    const coldwater = targetAt(text, 'coldwater');
    const mentions = [riverton, coldwater];
    const threatMentions = [threatAt(text, 'storm'), threatAt(text, 'flood')];
    expect(
      resolveClaimMovementDirection({
        text,
        targetMention: riverton,
        mentions,
        threatMentions,
        llmDirection: MovementDirection.WEST,
      }),
    ).toBe(MovementDirection.WEST);
    expect(
      resolveClaimMovementDirection({
        text,
        targetMention: coldwater,
        mentions,
        threatMentions,
        llmDirection: null,
      }),
    ).toBe(MovementDirection.NORTH);
  });

  it('keeps LLM direction when TARGET binding is equally distant', () => {
    const text = 'riverton westward course coldwater';
    const riverton = targetAt(text, 'riverton');
    const coldwater = targetAt(text, 'coldwater');
    expect(
      resolveClaimMovementDirection({
        text,
        targetMention: riverton,
        mentions: [riverton, coldwater],
        llmDirection: MovementDirection.SOUTH,
      }),
    ).toBe(MovementDirection.SOUTH);
  });

  it('does not let a parenthetical STATE steal direction from an accepted LLM TARGET', () => {
    const text = normalizeMessageText(
      'Storm Riverton (Northfield state) on a westward course',
    ).normalizedText;
    const riverton = targetAt(text, 'riverton');
    const state = targetAt(text, 'northfield state');
    expect(
      resolveClaimMovementDirection({
        text,
        targetMention: riverton,
        mentions: [riverton, state],
        directionTargetMentions: [riverton],
        threatMentions: [threatAt(text, 'storm')],
        llmDirection: null,
      }),
    ).toBe(MovementDirection.WEST);
  });
});

describe('bearingToMovementDirection', () => {
  it('rounds to eight compass points', () => {
    expect(bearingToMovementDirection([-25, 44], [-25, 45])).toBe(
      MovementDirection.NORTH,
    );
    expect(bearingToMovementDirection([-25, 44], [-24, 44])).toBe(
      MovementDirection.EAST,
    );
    expect(bearingToMovementDirection([-25, 44], [-25, 43])).toBe(
      MovementDirection.SOUTH,
    );
    expect(bearingToMovementDirection([-25, 44], [-26, 44])).toBe(
      MovementDirection.WEST,
    );
    expect(bearingToMovementDirection([-25, 44], [-24, 45])).toBe(
      MovementDirection.NORTH_EAST,
    );
  });
});
