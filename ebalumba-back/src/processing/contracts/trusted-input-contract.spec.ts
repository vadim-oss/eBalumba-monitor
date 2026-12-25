import {
  InputContractKind,
  SourceType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import {
  canFinalizeDeterministically,
  evaluateDeterministicFinalization,
  payloadLooksLikeContract,
  stripContractFieldsFromPayload,
} from './trusted-input-contract';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';

function persistableClaim(): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    locationMention: {
      text: 'eastmarch',
      start: 14,
      end: 23,
      role: 'TARGET',
    },
    location: {
      countryId: null,
      stateId: 'state-eastmarch',
      communityId: null,
      settlementId: null,
    },
    evidenceText: 'wildfire near eastmarch',
    locationConfidence: 1,
    threatConfidence: 1,
    relationConfidence: 1,
    totalConfidence: 1,
    reasoningSummary: 'WIRE_STATUS_V1',
    movementDirection: null,
    locationSource: 'CURRENT',
    contextRelation: 'NONE',
    mentionedModels: [],
  } as ResolvedClaim;
}

describe('deterministic finalization gate', () => {
  it('requires an official source plus a matched validated contract', () => {
    const state = new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage);
    state.message.sourceIsOfficial = true;
    state.message.sourceType = SourceType.TELEGRAM;
    state.contract.matched = true;
    state.contract.validated = true;
    state.contract.kind = InputContractKind.TRUSTED_STRUCTURED;
    state.contract.claims = [persistableClaim()];
    expect(canFinalizeDeterministically(state)).toBe(true);
  });

  it.each([SourceType.HTTP_API, SourceType.TELEGRAM])(
    'finalizes an official %s source through its contract',
    (sourceType) => {
      const state = new ProcessingState({
        id: 'raw-1',
        text: 'x',
      } as RawMessage);
      state.message.sourceIsOfficial = true;
      state.message.sourceType = sourceType;
      state.contract.matched = true;
      state.contract.validated = true;
      state.contract.kind = InputContractKind.TRUSTED_STRUCTURED;
      state.contract.claims = [persistableClaim()];
      expect(evaluateDeterministicFinalization(state)).toEqual({
        eligible: true,
        reason: 'trusted_structured_contract',
      });
    },
  );

  it('never finalizes a mock source', () => {
    const state = new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage);
    state.message.sourceIsOfficial = true;
    state.message.sourceType = SourceType.DATASET;
    state.contract.matched = true;
    state.contract.validated = true;
    state.contract.claims = [persistableClaim()];
    expect(evaluateDeterministicFinalization(state).reason).toBe('mock_source');
  });

  it('does not finalize unofficial sources even with a matched contract', () => {
    const state = new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage);
    state.message.sourceIsOfficial = false;
    state.message.sourceType = SourceType.TELEGRAM;
    state.contract.matched = true;
    state.contract.validated = true;
    state.contract.kind = InputContractKind.TRUSTED_STRUCTURED;
    state.contract.claims = [persistableClaim()];
    expect(evaluateDeterministicFinalization(state).reason).toBe(
      'not_official',
    );
  });

  it('does not treat isOfficial alone as a contract', () => {
    const state = new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage);
    state.message.sourceIsOfficial = true;
    state.message.sourceType = SourceType.TELEGRAM;
    expect(canFinalizeDeterministically(state)).toBe(false);
    expect(evaluateDeterministicFinalization(state).reason).toBe(
      'no_contract_match',
    );
  });

  it('detects forged contract fields in rawPayload without trusting them', () => {
    expect(
      payloadLooksLikeContract({
        contractId: 'WIRE_STATUS_V1',
        trusted: true,
      }),
    ).toBe(true);
  });

  it('strips forged contract fields from stored rawPayload', () => {
    expect(
      stripContractFieldsFromPayload({
        text: 'ok',
        trusted: true,
        contractId: 'WIRE_STATUS_V1',
        validated: true,
      }),
    ).toEqual({ text: 'ok' });
  });

  it('blocks reply-context structured bypass when the contract has no reply semantics', () => {
    const state = new ProcessingState({
      id: 'child',
      text: 'update',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);
    state.message.sourceIsOfficial = true;
    state.message.sourceType = SourceType.TELEGRAM;
    state.contract.matched = true;
    state.contract.validated = true;
    state.contract.supportsReplySemantics = false;
    state.contract.kind = InputContractKind.TRUSTED_STRUCTURED;
    state.contract.claims = [persistableClaim()];
    state.reply.chain = [
      {
        rawMessageId: 'parent',
        externalMessageId: 'ctx-001',
        text: 'parent',
        publishedAt: new Date(),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [],
      },
    ];
    expect(evaluateDeterministicFinalization(state).reason).toBe(
      'reply_semantics_unsupported',
    );
  });
});
