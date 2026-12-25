import { MessageOrigin, ResolutionMethod } from '../../common/enums';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from './processing-state';

function rawMessage(origin?: MessageOrigin): RawMessage {
  return {
    id: 'raw-1',
    sourceId: 'source-1',
    externalMessageId: '1',
    text: 'tornado spotted near Riverton',
    ingestOrigin: origin,
  } as RawMessage;
}

const GROUPS = [
  'message',
  'reply',
  'normalization',
  'extraction',
  'location',
  'rag',
  'claims',
  'decision',
  'llm',
  'contract',
  'timing',
] as const;

describe('ProcessingState', () => {
  it('starts every group with its defaults and takes the origin from the raw message', () => {
    const state = new ProcessingState(rawMessage(MessageOrigin.BULK));

    expect(state.message.raw.id).toBe('raw-1');
    expect(state.message.origin).toBe(MessageOrigin.BULK);
    expect(state.message.sourceWeight).toBe(0.5);
    expect(state.normalization.text).toBe('');
    expect(state.claims.resolved).toEqual([]);
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.RULE);
    expect(state.decision.deterministicFinalizationReason).toBe(
      'not_evaluated',
    );
    expect(new ProcessingState(rawMessage()).message.origin).toBe(
      MessageOrigin.LIVE,
    );
  });

  it('clones into new group objects with equal values', () => {
    const state = new ProcessingState(rawMessage());
    state.normalization.text = 'tornado spotted near riverton';
    state.claims.needLlm = true;
    state.rag.neighbors = [{ experienceId: 'e-1', score: 0.9 }];

    const copy = state.clone();

    expect(copy).toBeInstanceOf(ProcessingState);
    for (const group of GROUPS) {
      expect(copy[group]).not.toBe(state[group]);
      expect(copy[group]).toEqual(state[group]);
      expect(Object.getPrototypeOf(copy[group])).toBe(
        Object.getPrototypeOf(state[group]),
      );
    }
    expect(copy.message.raw).toBe(state.message.raw);
  });

  it('keeps the original unchanged when the clone is mutated', () => {
    const state = new ProcessingState(rawMessage());
    state.extraction.locationMentions = [];
    state.contract.parserDiagnostics = ['first'];
    const copy = state.clone();

    copy.normalization.text = 'changed';
    copy.decision.resolutionMethod = ResolutionMethod.LLM;
    copy.llm.used = true;
    copy.message.sourceIsOfficial = true;
    copy.contract.parserDiagnostics.push('second');
    copy.claims.resolved.push({} as never);
    copy.decision.signals.push({} as never);

    expect(state.normalization.text).toBe('');
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.RULE);
    expect(state.llm.used).toBe(false);
    expect(state.message.sourceIsOfficial).toBe(false);
    expect(state.contract.parserDiagnostics).toEqual(['first']);
    expect(state.claims.resolved).toEqual([]);
    expect(state.decision.signals).toEqual([]);
  });

  it('keeps the clone unchanged when the original is mutated afterwards', () => {
    const state = new ProcessingState(rawMessage());
    const copy = state.clone();

    state.reply.chain.push({} as never);
    state.location.usedDefaultRegion = true;

    expect(copy.reply.chain).toEqual([]);
    expect(copy.location.usedDefaultRegion).toBe(false);
  });
});
