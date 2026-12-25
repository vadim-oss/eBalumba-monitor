import {
  MessageDecision,
  RagShadowGateDecision,
  SignalKind,
  ThreatAction,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { ShadowComputation } from '../rag-shadow-evaluation.service';
import { ShadowReplayAccumulator } from './shadow-replay';

function computation(input: {
  decision: RagShadowGateDecision;
  exactMatch?: boolean | null;
  mismatchReasons?: string[];
  reasons?: string[];
  claims?: ResolvedClaim[];
  reference?: ResolvedClaim[];
  messageDecision?: MessageDecision;
}): ShadowComputation {
  return {
    run: {
      messageDecision: input.messageDecision ?? MessageDecision.ACTIONABLE,
    },
    experience: null,
    locationPlaceholders: {},
    referenceClaims: input.reference ?? [],
    resolved: {
      decision: input.decision,
      claims: input.claims ?? [],
      reasons: input.reasons ?? [],
    },
    comparison: {
      exactMatch: input.exactMatch ?? null,
      mismatchReasons: input.mismatchReasons ?? [],
    },
  } as unknown as ShadowComputation;
}

const END_CLAIM = {
  kind: SignalKind.THREAT,
  action: ThreatAction.END,
  threatType: null,
} as unknown as ResolvedClaim;

describe('ShadowReplayAccumulator', () => {
  it('counts precision, coverage, false END, auto-ignore and rejections', () => {
    const acc = new ShadowReplayAccumulator(10);
    acc.add({
      understandingRunId: 'ok',
      computation: computation({
        decision: RagShadowGateDecision.ACCEPTED_ACTIONABLE,
        exactMatch: true,
      }),
    });
    acc.add({
      understandingRunId: 'false-end',
      computation: computation({
        decision: RagShadowGateDecision.ACCEPTED_ACTIONABLE,
        exactMatch: false,
        mismatchReasons: ['ACTION_MISMATCH'],
        claims: [END_CLAIM],
      }),
    });
    acc.add({
      understandingRunId: 'ignored-right',
      computation: computation({
        decision: RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
        messageDecision: MessageDecision.NON_ACTIONABLE,
      }),
    });
    acc.add({
      understandingRunId: 'ignored-wrong',
      computation: computation({
        decision: RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
        messageDecision: MessageDecision.ACTIONABLE,
      }),
    });
    acc.add({
      understandingRunId: 'rejected',
      computation: computation({
        decision: RagShadowGateDecision.REJECTED,
        reasons: ['TOO_FEW_NEIGHBORS'],
      }),
    });
    acc.addFailure();
    const { summary, details } = acc.result();
    expect(summary).toMatchObject({
      replayed: 5,
      failed: 1,
      acceptedActionable: 2,
      actionableExactMatch: 1,
      actionableMismatch: 1,
      autoResolvePrecision: 0.5,
      falseEndCount: 1,
      acceptedNonActionable: 2,
      nonActionableCorrect: 1,
      missedActionable: 1,
      coverage: 4 / 5,
      mismatchReasons: { ACTION_MISMATCH: 1 },
      gateRejectionReasons: { TOO_FEW_NEIGHBORS: 1 },
    });
    expect(details.map((item) => [item.understandingRunId, item.kind])).toEqual(
      [
        ['false-end', 'ACTIONABLE_MISMATCH'],
        ['false-end', 'FALSE_END'],
        ['ignored-wrong', 'NON_ACTIONABLE_WRONG'],
      ],
    );
  });

  it('caps details and reports null rates when nothing was accepted', () => {
    const acc = new ShadowReplayAccumulator(0);
    acc.add({
      understandingRunId: 'rejected',
      computation: computation({ decision: RagShadowGateDecision.UNAVAILABLE }),
    });
    const { summary, details } = acc.result();
    expect(summary.autoResolvePrecision).toBeNull();
    expect(summary.coverage).toBe(0);
    expect(details).toEqual([]);
  });
});
