import { SourceType } from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { Source } from '../../source/entities/source.entity';
import { ProcessingState } from '../state/processing-state';
import { AuditContractNode } from './audit-contract.node';

const WIRE_SOURCE = {
  id: 'source-wire',
  externalId: 'arcadia-emergency-wire',
  type: SourceType.HTTP_API,
  isOfficial: true,
} as Source;

function wireState(): ProcessingState {
  const state = new ProcessingState({
    id: 'raw-1',
    text: 'ALERT | Northfield | STORM_TORNADO | ACTIVE',
    sourceId: WIRE_SOURCE.id,
  } as RawMessage);
  state.message.source = WIRE_SOURCE;
  return state;
}

describe('AuditContractNode', () => {
  it('always runs and stamps the contract verdict on the raw message', async () => {
    const node = new AuditContractNode();
    const state = wireState();
    state.contract.id = 'WIRE_STATUS_V1';
    state.contract.version = '1';
    state.contract.matched = true;
    state.contract.validated = true;
    state.decision.deterministicFinalizationEligible = true;
    state.decision.deterministicFinalizationReason = 'trusted_contract';

    expect(node.shouldRun(state)).toBe(true);
    await node.execute(state);

    expect(state.message.raw).toMatchObject({
      inputContractId: 'WIRE_STATUS_V1',
      inputContractVersion: '1',
      contractMatched: true,
      contractValidated: true,
      deterministicFinalizationEligible: true,
      deterministicFinalizationReason: 'trusted_contract',
      contractResultSnapshot: null,
    });
  });
});
