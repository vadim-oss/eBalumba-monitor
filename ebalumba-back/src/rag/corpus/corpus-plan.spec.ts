import { Logger } from '@nestjs/common';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { ClaimLocationSource } from '../../common/enums';
import { planCorpus } from './corpus-plan';
import { corpusRawMessageId } from './corpus-sources';
import { expectedCorpusSplits } from './corpus-split';
import { seededCorpusPlanContext } from './testing/seeded-corpus-context';

type Row = Record<string, unknown> & { id: string };

function row(
  id: string,
  text: string,
  claims: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
): Row {
  return {
    id,
    sourceExternalId: 'northfield-watch',
    text,
    publishedAt: '2026-09-01T10:00:00.000Z',
    label: {
      messageDecision: claims.length > 0 ? 'ACTIONABLE' : 'NON_ACTIONABLE',
      messageClass: claims.length > 0 ? 'THREAT' : 'WEATHER',
      claims,
    },
    split: 'TRAIN',
    cluster: id,
    ...extra,
  };
}

function tornado(region: string, mention: string): Record<string, unknown> {
  return {
    kind: 'THREAT',
    action: 'START',
    threatType: 'STORM_TORNADO',
    region,
    mention,
  };
}

function file(rows: Row[]): string {
  return rows.map((item) => JSON.stringify(item)).join('\n');
}

/** The rows with every split set to the computed cluster split. */
function withComputedSplits(rows: Row[]): Row[] {
  const splits = expectedCorpusSplits(
    rows.map((item) => ({
      id: item.id,
      cluster: String(item.cluster),
      replyTo: (item.replyTo as string | undefined) ?? null,
      split: 'TRAIN' as const,
    })),
  );
  return rows.map((item) => ({ ...item, split: splits.get(item.id) }));
}

describe('planCorpus', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });
  afterAll(() => {
    Logger.overrideLogger(['error', 'warn']);
  });

  it('links a reviewed label against the real extraction', async () => {
    const plan = await planCorpus(
      file(
        withComputedSplits([
          row('riverton', 'Tornado spotted near Riverton', [
            tornado('RIVERTON', 'riverton'),
          ]),
        ]),
      ),
      seededCorpusPlanContext(),
    );

    expect(plan.problems).toEqual([]);
    const [planned] = plan.rows;
    const [claim] = planned.run.resolvedClaims as ResolvedClaim[];
    expect(planned.run.resolvedClaims).toHaveLength(1);
    expect(claim).toMatchObject({
      kind: 'THREAT',
      action: 'START',
      threatType: 'STORM_TORNADO',
    });
    expect(claim.location.communityId).toBe('RIVERTON');
    expect(claim.locationMention).toMatchObject({
      text: 'riverton',
      role: 'TARGET',
    });
    expect(planned.canonical.context.claimSkeleton).toEqual([
      expect.objectContaining({ locationPlaceholder: 'COMMUNITY_1_1' }),
    ]);
  });

  it('names the reply ancestor a REPLY claim reads its place from', async () => {
    const rows = withComputedSplits([
      row('parent', 'Tornado spotted near Hollowmere', [
        tornado('HOLLOWMERE', 'hollowmere'),
      ]),
      row(
        'child',
        'Same place, now large hail as well',
        [
          {
            ...tornado('HOLLOWMERE', 'hollowmere'),
            threatType: 'STORM_HAIL',
            locationSource: 'REPLY',
            contextRelation: 'ADDITIONAL_THREAT',
          },
        ],
        { replyTo: 'parent', cluster: 'parent' },
      ),
    ]);
    const plan = await planCorpus(file(rows), seededCorpusPlanContext('v1'));

    expect(plan.problems).toEqual([]);
    const child = plan.rows.find((item) => item.row.id === 'child');
    expect(child?.run.resolvedClaims).toEqual([
      expect.objectContaining({
        locationSource: ClaimLocationSource.REPLY,
        replyDepth: 1,
        contextRawMessageId: corpusRawMessageId('v1', 'parent'),
      }),
    ]);
  });

  it('refuses invalid rows with the reason and plans none of them', async () => {
    const rows = withComputedSplits([
      row('valid', 'Tornado spotted near Riverton', [
        tornado('RIVERTON', 'riverton'),
      ]),
      row('unknown-code', 'Tornado spotted near Riverton', [
        tornado('NOWHERE', 'riverton'),
      ]),
      row('not-mentioned', 'Tornado spotted near Riverton', [
        tornado('BIRCHWOOD', 'birchwood'),
      ]),
      row(
        'via-place',
        'Storm cell moving from Westhaven via Highmoor toward Lakeshire',
        [{ ...tornado('HIGHMOOR', 'highmoor'), threatType: 'STORM' }],
      ),
      row('orphan-reply', 'Same place, now hail', [], { replyTo: 'later' }),
      row('unknown-source', 'Hail in Riverton', [], {
        sourceExternalId: 'no-such-source',
      }),
    ]);
    const text = `${file(rows)}\nnot json\n${JSON.stringify(rows[0])}`;

    const plan = await planCorpus(text, seededCorpusPlanContext());

    const reasons = (id: string) =>
      plan.problems
        .filter((problem) => (problem.id ?? 'line') === id)
        .map((problem) => problem.reason)
        .join(' | ');
    expect(reasons('unknown-code')).toBe('unknown_region: NOWHERE');
    expect(reasons('not-mentioned')).toContain('OUTSIDE_ALLOWLIST');
    expect(reasons('via-place')).toMatch(/ROLE_CONFLICT|NON_TARGET/);
    expect(reasons('orphan-reply')).toBe('reply_parent_not_before_row: later');
    expect(reasons('unknown-source')).toBe('unknown_source: no-such-source');
    expect(reasons('line')).toBe('invalid_json');
    expect(reasons('valid')).toBe('duplicate_id');
    expect(plan.rows.map((item) => item.row.id)).toEqual(['valid']);
  });

  it('refuses a split that is not the computed cluster split', async () => {
    const rows = withComputedSplits([
      row(
        'a-1',
        'Tornado spotted near Riverton',
        [tornado('RIVERTON', 'riverton')],
        {
          cluster: 'same',
        },
      ),
      row(
        'a-2',
        'Tornado seen near Riverton',
        [tornado('RIVERTON', 'riverton')],
        {
          cluster: 'same',
        },
      ),
    ]);
    const flipped = rows.map((item, index) =>
      index === 1
        ? {
            ...item,
            split: item.split === 'TRAIN' ? 'GOLDEN_HOLDOUT' : 'TRAIN',
          }
        : item,
    );

    const plan = await planCorpus(file(flipped), seededCorpusPlanContext());

    expect(plan.problems.map((problem) => problem.reason)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^split_not_computed/),
        'cluster_on_both_sides: same',
      ]),
    );
  });

  it('plans the same file to the same fingerprints, and a changed row only', async () => {
    const rows = withComputedSplits([
      row('one', 'Tornado spotted near Riverton', [
        tornado('RIVERTON', 'riverton'),
      ]),
      row('two', 'Tornado spotted near Birchwood', [
        tornado('BIRCHWOOD', 'birchwood'),
      ]),
    ]);
    const first = await planCorpus(file(rows), seededCorpusPlanContext());
    const again = await planCorpus(file(rows), seededCorpusPlanContext());
    const changed = await planCorpus(
      file([rows[0], { ...rows[1], text: 'Tornado seen near Birchwood' }]),
      seededCorpusPlanContext(),
    );

    const prints = (plan: typeof first) =>
      plan.rows.map((item) => item.fingerprint);
    expect(prints(again)).toEqual(prints(first));
    expect(prints(changed)[0]).toBe(prints(first)[0]);
    expect(prints(changed)[1]).not.toBe(prints(first)[1]);
  });
});
