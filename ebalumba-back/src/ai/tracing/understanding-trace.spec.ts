import { SourceType } from '../../common/enums';
import {
  TRACE_STAGES,
  batchTrace,
  traceRunConfig,
  type TracedMessage,
} from './understanding-trace';

const TELEGRAM_MESSAGE: TracedMessage = {
  rawMessageId: 'raw-1',
  sourceId: 'source-1',
  sourceKind: SourceType.TELEGRAM,
};
const HTTP_MESSAGE: TracedMessage = {
  rawMessageId: 'raw-2',
  sourceId: 'source-2',
  sourceKind: SourceType.HTTP_API,
};

describe('traceRunConfig', () => {
  it('names a graph run "understanding" and carries the message identity', () => {
    expect(
      traceRunConfig({
        stage: TRACE_STAGES.graph,
        messages: [TELEGRAM_MESSAGE],
      }),
    ).toEqual({
      runName: 'understanding',
      tags: ['understanding', 'telegram', 'graph'],
      metadata: {
        rawMessageId: 'raw-1',
        sourceId: 'source-1',
        sourceKind: 'telegram',
      },
    });
  });

  it('adds prompt, provider and model to an LLM call', () => {
    expect(
      traceRunConfig({
        stage: TRACE_STAGES.claimLinking,
        messages: [HTTP_MESSAGE],
        prompt: { id: 'claim-linking', version: 12 },
        model: { provider: 'openai', model: 'gpt-5-mini' },
        batch: { batchId: 'batch-1', batchSize: 1 },
      }),
    ).toEqual({
      runName: 'claim-linking',
      tags: ['understanding', 'http_api', 'claim-linking'],
      metadata: {
        rawMessageId: 'raw-2',
        sourceId: 'source-2',
        sourceKind: 'http_api',
        promptId: 'claim-linking',
        promptVersion: 12,
        provider: 'openai',
        model: 'gpt-5-mini',
        batchId: 'batch-1',
        batchSize: 1,
      },
    });
  });

  it('lists every message of a batched call and tags each source kind once', () => {
    const third = { ...TELEGRAM_MESSAGE, rawMessageId: 'raw-3' };
    const config = traceRunConfig({
      ...batchTrace([
        { stage: TRACE_STAGES.claimLinking, messages: [TELEGRAM_MESSAGE] },
        { stage: TRACE_STAGES.claimLinking, messages: [HTTP_MESSAGE] },
        { stage: TRACE_STAGES.claimLinking, messages: [third] },
      ]),
      batch: { batchId: 'batch-7', batchSize: 3 },
    });

    expect(config.runName).toBe('claim-linking-batch');
    expect(config.tags).toEqual([
      'understanding',
      'telegram',
      'http_api',
      'claim-linking',
    ]);
    expect(config.metadata).toEqual({
      rawMessageIds: ['raw-1', 'raw-2', 'raw-3'],
      sourceIds: ['source-1', 'source-2'],
      sourceKinds: ['telegram', 'http_api'],
      batchId: 'batch-7',
      batchSize: 3,
    });
  });

  it('tags a message without a known source kind as unknown-source', () => {
    const config = traceRunConfig({
      stage: TRACE_STAGES.ambiguityAgent,
      messages: [{ ...TELEGRAM_MESSAGE, sourceKind: null }],
    });
    expect(config.runName).toBe('ambiguity-agent');
    expect(config.tags).toEqual([
      'understanding',
      'unknown-source',
      'ambiguity-agent',
    ]);
  });

  it('refuses a trace without a message', () => {
    expect(() =>
      traceRunConfig({ stage: TRACE_STAGES.graph, messages: [] }),
    ).toThrow(/names no message/);
    expect(() => batchTrace([])).toThrow(/at least one request/);
  });
});
