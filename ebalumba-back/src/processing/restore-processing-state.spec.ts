import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
  UnderstandingRunStatus,
} from '../common/enums';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { Signal } from '../threat/entities/signal.entity';
import { SignalService } from '../threat/signal.service';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import {
  currentMessageSnapshot,
  extractionSnapshot,
} from './message-understanding.service';
import { replyContextChainSnapshot } from './reply-context-chain';
import { ProcessingState } from './state/processing-state';
import {
  InvalidStoredRunError,
  restoreProcessingStateFromRun,
} from './restore-processing-state';

const STORED_CLAIM = {
  index: 0,
  kind: SignalKind.THREAT,
  action: ThreatAction.START,
  threatType: ThreatType.STORM_WIND,
  locationMention: {
    text: 'port aldin',
    start: 18,
    end: 28,
    role: LocationMentionRole.TARGET,
  },
  location: {
    countryId: null,
    stateId: 'state-southport',
    communityId: 'community-port-aldin',
    settlementId: null,
  },
  evidenceText: 'High winds toward Port Aldin',
  locationConfidence: 0.9,
  threatConfidence: 0.88,
  relationConfidence: 0.9,
  totalConfidence: 0.8,
  reasoningSummary: 'deterministic',
  movementDirection: null,
  locationSource: ClaimLocationSource.CURRENT,
  contextRelation: ClaimContextRelation.NONE,
  mentionedModels: [],
};

function run(resolvedClaims: unknown): MessageUnderstandingRun {
  return {
    id: 'run-1',
    status: UnderstandingRunStatus.COMPLETED,
    resolvedClaims,
    rejectedClaims: [],
    claimsNeedLlm: false,
    claimsLinkReason: '',
    llmProvider: null,
    currentMessageSnapshot: { normalizedText: 'high winds', textHash: 'h' },
  } as MessageUnderstandingRun;
}

const RAW = {
  id: 'raw-1',
  text: 'High winds toward Port Aldin',
  sourceId: 'source-1',
} as RawMessage;

describe('restoreProcessingStateFromRun', () => {
  it('restores the stored claims of a run', () => {
    const state = restoreProcessingStateFromRun(RAW, run([STORED_CLAIM]));
    expect(state.message.runId).toBe('run-1');
    expect(state.claims.resolved).toEqual([STORED_CLAIM]);
    expect(state.normalization.text).toBe('high winds');
  });

  it('refuses a run whose stored claim does not match the schema', () => {
    expect(() =>
      restoreProcessingStateFromRun(
        RAW,
        run([STORED_CLAIM, { ...STORED_CLAIM, action: 'HOVER' }]),
      ),
    ).toThrow(InvalidStoredRunError);
    let thrown: unknown;
    try {
      restoreProcessingStateFromRun(RAW, run([{ kind: SignalKind.THREAT }]));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidStoredRunError);
    expect(thrown).toMatchObject({ runId: 'run-1', claimIndex: 0 });
  });

  it('restores the provider and model that answered the run', () => {
    const state = restoreProcessingStateFromRun(RAW, {
      ...run([STORED_CLAIM]),
      llmProvider: 'gemini',
      llmModel: 'gemini-2.5-flash',
    });
    expect(state.llm).toMatchObject({
      used: true,
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    });
  });

  describe('downstream retry publishes what the first run published', () => {
    const REROUTE_CLAIM = {
      ...STORED_CLAIM,
      index: 1,
      evidenceText: 'heading on to Millbrook',
      locationMention: { ...STORED_CLAIM.locationMention, text: 'millbrook' },
      location: {
        ...STORED_CLAIM.location,
        communityId: 'community-millbrook',
      },
      locationSource: ClaimLocationSource.REPLY,
      contextRelation: ClaimContextRelation.REROUTE,
    };

    /** The state of a first run: trusted source, resolved place, broken reply chain. */
    function firstRunState(): ProcessingState {
      const state = new ProcessingState(RAW);
      state.message.runId = 'run-1';
      state.message.sourceWeight = 0.95;
      state.message.defaultRegionId = 'state-southport';
      state.reply.truncated = true;
      state.reply.stopReason = 'MAX_DEPTH';
      state.location.resolution = {
        method: 'ALIAS',
        selected: [],
        ambiguousCandidates: [],
        defaultRegionId: 'state-southport',
      };
      state.claims.resolved = [STORED_CLAIM, REROUTE_CLAIM];
      state.decision.messageDecision = MessageDecision.ACTIONABLE;
      state.decision.messageClass = MessageClass.THREAT;
      state.decision.resolutionMethod = ResolutionMethod.RULE;
      return state;
    }

    /** The run row the first run stores, built by the same snapshot writers. */
    function storedRun(state: ProcessingState): MessageUnderstandingRun {
      return {
        ...run(state.claims.resolved),
        messageDecision: state.decision.messageDecision,
        messageClass: state.decision.messageClass,
        resolutionMethod: state.decision.resolutionMethod,
        currentMessageSnapshot: currentMessageSnapshot(state),
        extractionSnapshot: extractionSnapshot(state),
        replyContextSnapshot: replyContextChainSnapshot(state.reply.chain, {
          truncated: state.reply.truncated,
          stopReason: state.reply.stopReason,
          missingAncestor: state.reply.missingAncestor,
        }),
      };
    }

    async function persisted(state: ProcessingState): Promise<Signal[]> {
      const repo = {
        findOne: async () => null,
        create: (value: Partial<Signal>) => ({ ...value }),
        save: async (value: Signal) => value,
      };
      const signals = {
        manager: {
          transaction: <T>(
            work: (trx: { getRepository: () => typeof repo }) => Promise<T>,
          ) => work({ getRepository: () => repo }),
        },
      };
      const regions = { find: async () => [] };
      return new SignalService(
        signals as never,
        regions as never,
      ).persistFromState(state);
    }

    it('restores source weight, location resolution and reply flags', () => {
      const first = firstRunState();
      const restored = restoreProcessingStateFromRun(RAW, storedRun(first));
      expect(restored.message.sourceWeight).toBe(0.95);
      expect(restored.message.defaultRegionId).toBe('state-southport');
      expect(restored.location.resolution).toEqual(first.location.resolution);
      expect(restored.reply.truncated).toBe(true);
      expect(restored.reply.missingAncestor).toBe(false);
      expect(restored.reply.stopReason).toBe('MAX_DEPTH');
    });

    it('persists the same Signals as the first run', async () => {
      const first = firstRunState();
      const restored = restoreProcessingStateFromRun(RAW, storedRun(first));
      const firstSignals = await persisted(first);
      const retrySignals = await persisted(restored);

      expect(retrySignals).toEqual(firstSignals);
      // The REROUTE claim over a truncated chain is filtered both times.
      expect(retrySignals.map((signal) => signal.evidenceText)).toEqual([
        STORED_CLAIM.evidenceText,
      ]);
      expect(retrySignals[0].sourceConfidence).toBe(0.95);
      expect(retrySignals[0].locationResolution).toEqual(
        first.location.resolution,
      );
    });

    it('falls back to the loaded source when the snapshot holds no weight', () => {
      const raw = {
        ...RAW,
        source: { trustWeight: 0.3, defaultRegionId: null, isOfficial: true },
      } as RawMessage;
      const restored = restoreProcessingStateFromRun(raw, run([STORED_CLAIM]));
      expect(restored.message.sourceWeight).toBe(0.3);
      expect(restored.message.sourceIsOfficial).toBe(true);
    });
  });
});
