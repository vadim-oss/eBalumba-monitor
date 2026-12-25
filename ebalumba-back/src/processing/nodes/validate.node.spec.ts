import { Logger } from '@nestjs/common';
import { ClaimRejectionReason, ResolutionMethod } from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../state/processing-state';
import { ValidateNode } from './validate.node';
import { LocalRagContractViolation } from '../local-rag-contract-violation';

describe('ValidateNode', () => {
  it('always runs', () => {
    const state = new ProcessingState({ id: 'raw-1', text: '' } as RawMessage);
    expect(new ValidateNode().shouldRun(state)).toBe(true);
  });

  it('throws LocalRagContractViolation instead of silently dropping LOCAL_RAG claims', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Changed course to Bayside',
    } as RawMessage);
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    state.claims.resolved = [
      {
        index: 0,
        kind: 'THREAT',
      } as never,
      {
        index: 1,
        kind: 'THREAT',
        action: 'START',
        threatType: 'STORM_WIND',
        locationMention: { text: 'x', start: 0, end: 1, role: 'TARGET' },
        location: {
          countryId: null,
          stateId: 'state-1',
          communityId: 'community-1',
          settlementId: null,
        },
        evidenceText: 'ok',
        locationConfidence: 0.9,
        threatConfidence: 0.9,
        relationConfidence: 0.9,
        totalConfidence: 0.5,
        reasoningSummary: 'LOCAL_RAG a:0.990',
        movementDirection: null,
      } as never,
    ];
    await expect(new ValidateNode().execute(state)).rejects.toThrow(
      LocalRagContractViolation,
    );
    expect(state.claims.resolved).toHaveLength(2);
  });

  it('moves a claim that fails the schema to the rejected claims and logs it', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Changed course to Bayside',
    } as RawMessage);
    state.decision.resolutionMethod = ResolutionMethod.LLM;
    state.claims.resolved = [{ index: 3, kind: 'THREAT' } as never];

    await new ValidateNode().execute(state);

    expect(state.claims.resolved).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        index: 3,
        rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
      }),
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('resolved_claim_invalid'),
    );
    warn.mockRestore();
  });
});
