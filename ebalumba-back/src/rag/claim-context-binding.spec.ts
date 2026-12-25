import { ClaimLocationSource } from '../common/enums';
import {
  bindDonorAntecedent,
  claimContextConflict,
} from './claim-context-binding';
import {
  claimSkeletonKey,
  type ClaimSkeletonItem,
  type LocationPlaceholderMapping,
} from './claim-skeleton';

function replyOccurrence(rawMessageId: string, replyDepth: number) {
  return {
    mentionText: 'x',
    start: 0,
    end: 1,
    provenance: ClaimLocationSource.REPLY,
    rawMessageId,
    replyDepth,
  };
}

const MAPPING: LocationPlaceholderMapping = {
  COMMUNITY_1_1: { regionId: 'r1', occurrences: [replyOccurrence('other', 1)] },
  COMMUNITY_1_2: {
    regionId: 'r2',
    occurrences: [replyOccurrence('parent', 1)],
  },
  COMMUNITY_1_3: {
    regionId: 'r3',
    occurrences: [replyOccurrence('parent', 1)],
  },
};

type Context = {
  contextRawMessageId?: string | null;
  replyDepth?: number | null;
};

describe('bindDonorAntecedent (shared by resolver and integrity validator)', () => {
  it.each<
    [
      string,
      Context,
      Context | undefined,
      ReturnType<typeof bindDonorAntecedent>,
    ]
  >([
    [
      'binds the first placeholder occurring in the antecedent',
      { contextRawMessageId: 'parent', replyDepth: 1 },
      undefined,
      {
        ok: true,
        placeholder: 'COMMUNITY_1_2',
        rawMessageId: 'parent',
        replyDepth: 1,
      },
    ],
    [
      'falls back to the claim context',
      {},
      { contextRawMessageId: 'parent', replyDepth: 1 },
      {
        ok: true,
        placeholder: 'COMMUNITY_1_2',
        rawMessageId: 'parent',
        replyDepth: 1,
      },
    ],
    [
      'takes the id from the item and the depth from the claim',
      { contextRawMessageId: 'parent', replyDepth: null },
      { contextRawMessageId: null, replyDepth: 1 },
      {
        ok: true,
        placeholder: 'COMMUNITY_1_2',
        rawMessageId: 'parent',
        replyDepth: 1,
      },
    ],
    [
      'reports conflicting message ids',
      { contextRawMessageId: 'parent', replyDepth: 1 },
      { contextRawMessageId: 'other', replyDepth: 1 },
      { ok: false, failure: 'CONTEXT_CONFLICT' },
    ],
    [
      'reports conflicting depths',
      { contextRawMessageId: 'parent', replyDepth: 1 },
      { contextRawMessageId: 'parent', replyDepth: 2 },
      { ok: false, failure: 'CONTEXT_CONFLICT' },
    ],
    [
      'reports a missing depth',
      { contextRawMessageId: 'parent' },
      undefined,
      { ok: false, failure: 'CONTEXT_MISSING' },
    ],
    [
      'treats a non-finite depth as missing',
      { contextRawMessageId: 'parent', replyDepth: Number.NaN },
      undefined,
      { ok: false, failure: 'CONTEXT_MISSING' },
    ],
    [
      'reports an antecedent without any occurrence',
      { contextRawMessageId: 'parent', replyDepth: 2 },
      undefined,
      { ok: false, failure: 'ANTECEDENT_UNBOUND' },
    ],
  ])('%s', (_, item, claim, expected) => {
    expect(bindDonorAntecedent(item, claim, MAPPING)).toEqual(expected);
  });

  it('treats a side without a value as no conflict', () => {
    expect(claimContextConflict({ contextRawMessageId: 'a' }, undefined)).toBe(
      false,
    );
    expect(claimContextConflict({ replyDepth: null }, { replyDepth: 3 })).toBe(
      false,
    );
  });
});

describe('claimSkeletonKey', () => {
  it('keeps its serialized form: only consensus fields, in fixed order', () => {
    const item = {
      kind: 'THREAT',
      action: 'START',
      threatType: 'WILDFIRE',
      role: 'TARGET',
      scopeType: 'COMMUNITY',
      movementDirection: null,
      infoHorizon: null,
      locationSource: 'CURRENT',
      contextRelation: 'NONE',
      locationPlaceholder: 'COMMUNITY_1_1',
      contextRawMessageId: 'ignored',
      replyDepth: 7,
    } as unknown as ClaimSkeletonItem;

    expect(claimSkeletonKey([item])).toBe(
      '[{"kind":"THREAT","action":"START","threatType":"WILDFIRE","role":"TARGET","scopeType":"COMMUNITY","movementDirection":null,"infoHorizon":null,"locationSource":"CURRENT","contextRelation":"NONE","locationPlaceholder":"COMMUNITY_1_1"}]',
    );
  });
});
