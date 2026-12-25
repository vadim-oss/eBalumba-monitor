import { MessageOrigin, SourceType } from '../common/enums';
import { TraceCapture } from '../ai/testing/trace-capture';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import {
  UNDERSTANDING_NODE_KEYS,
  type UnderstandingNodeKey,
  type UnderstandingNodes,
} from './graph/understanding-node-keys';
import {
  UNDERSTANDING_RECURSION_LIMIT,
  buildUnderstandingGraph,
} from './graph/understanding.graph';
import { LlmUnavailableError } from './llm-freshness';
import { LlmSkipReason } from './llm-skip-reason';
import type { PipelineNode } from './nodes/pipeline-node';
import type { ProcessingState } from './state/processing-state';
import { UnderstandingPipeline } from './understanding.pipeline';

const SOURCE = {
  id: 'source-1',
  externalId: 'northfield-watch',
  trustWeight: 0.6,
  defaultRegionId: 'NORTHFIELD',
  isOfficial: true,
  type: SourceType.HTTP_API,
};

function rawMessage(overrides: Partial<RawMessage> = {}): RawMessage {
  return {
    id: 'raw-1',
    text: 'Tornado warning for Riverton',
    sourceId: 'source-1',
    ...overrides,
  } as RawMessage;
}

interface StubNode {
  effect?: (state: ProcessingState) => void;
  skipReason?: (state: ProcessingState) => string | null;
}

function harness(
  stubs: Partial<Record<UnderstandingNodeKey, StubNode>> = {},
  options: { source?: typeof SOURCE | null } = {},
) {
  const order: string[] = [];
  const nodes = Object.fromEntries(
    UNDERSTANDING_NODE_KEYS.map((key): [string, PipelineNode] => {
      const stub = stubs[key] ?? {};
      return [
        key,
        {
          name: key,
          shouldRun: (state) => (stub.skipReason?.(state) ?? null) === null,
          skipReason: (state) => stub.skipReason?.(state) ?? null,
          execute: (state) => {
            order.push(key);
            stub.effect?.(state);
            return Promise.resolve(state);
          },
        },
      ];
    }),
  ) as unknown as UnderstandingNodes;
  const graph = buildUnderstandingGraph(nodes);
  const invoke = jest.spyOn(graph, 'invoke');
  const sources = {
    findById: jest.fn(() =>
      Promise.resolve(options.source === undefined ? SOURCE : options.source),
    ),
  };
  const pipeline = new UnderstandingPipeline(graph, sources as never);
  const debug = jest.fn();
  Object.assign(pipeline, { logger: { debug } });
  const debugEvents = () =>
    (debug.mock.calls as [string][]).map(
      ([line]) => JSON.parse(line) as Record<string, unknown>,
    );
  return { pipeline, order, debugEvents, invoke, graph, sources };
}

describe('UnderstandingPipeline', () => {
  it('invokes the graph as one named run tagged with the message and source', async () => {
    const { pipeline, invoke } = harness();

    await pipeline.run(rawMessage());

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        runName: 'understanding',
        tags: ['understanding', 'http_api', 'graph'],
        metadata: {
          rawMessageId: 'raw-1',
          sourceId: 'source-1',
          sourceKind: 'http_api',
        },
        recursionLimit: UNDERSTANDING_RECURSION_LIMIT,
      }),
    );
  });

  it('starts the graph run with its name, tags and metadata, inherited by the node runs', async () => {
    const { graph, sources } = harness();
    const capture = new TraceCapture();
    const pipeline = new UnderstandingPipeline(
      graph.withConfig({ callbacks: [capture] }),
      sources as never,
    );

    await pipeline.run(rawMessage());

    expect(capture.rootRuns).toHaveLength(1);
    const [root] = capture.rootRuns;
    expect(root.runName).toBe('understanding');
    expect(root.tags).toEqual(['understanding', 'http_api', 'graph']);
    expect(root.metadata).toMatchObject({
      rawMessageId: 'raw-1',
      sourceId: 'source-1',
      sourceKind: 'http_api',
    });
    const normalize = capture.runs.find((run) => run.runName === 'normalize');
    expect(normalize?.metadata).toMatchObject({ rawMessageId: 'raw-1' });
  });

  it('tags a message whose source is unknown as unknown-source', async () => {
    const { pipeline, invoke } = harness({}, { source: null });

    await pipeline.run(rawMessage());

    expect(invoke.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        tags: ['understanding', 'unknown-source', 'graph'],
      }),
    );
  });

  it('hands every node a copy, so later nodes cannot change an earlier state', async () => {
    const seen: ProcessingState[] = [];
    const { pipeline } = harness({
      normalize: {
        effect: (state) => {
          state.normalization.text = 'first';
          state.contract.parserDiagnostics.push('first');
          seen.push(state);
        },
      },
      semantics: {
        effect: (state) => {
          state.normalization.text = 'second';
          state.contract.parserDiagnostics.push('second');
          seen.push(state);
        },
      },
    });

    const final = await pipeline.run(rawMessage());

    expect(seen[0]).not.toBe(seen[1]);
    expect(seen[0].normalization.text).toBe('first');
    expect(seen[0].contract.parserDiagnostics).toEqual(['first']);
    expect(final.normalization.text).toBe('second');
    expect(final.contract.parserDiagnostics).toEqual(['first', 'second']);
    expect(final.message.raw).toBe(seen[0].message.raw);
  });

  it('seeds the state from the source and the requested origin', async () => {
    const { pipeline } = harness();

    const state = await pipeline.run(rawMessage(), {
      origin: MessageOrigin.BULK,
    });

    expect(state.message.origin).toBe(MessageOrigin.BULK);
    expect(state.message.source).toBe(SOURCE);
    expect(state.message.sourceWeight).toBe(0.6);
    expect(state.message.defaultRegionId).toBe('NORTHFIELD');
    expect(state.message.sourceIsOfficial).toBe(true);
    expect(state.message.sourceType).toBe(SourceType.HTTP_API);
  });

  it('uses neutral defaults when the source is unknown', async () => {
    const { pipeline } = harness({}, { source: null });

    const state = await pipeline.run(rawMessage());

    expect(state.message.source).toBeNull();
    expect(state.message.sourceWeight).toBe(0.5);
    expect(state.message.defaultRegionId).toBeNull();
    expect(state.message.sourceIsOfficial).toBe(false);
    expect(state.message.sourceType).toBeNull();
  });

  it('skips a node whose precondition says no and logs the reason at debug', async () => {
    const { pipeline, order, debugEvents } = harness({
      loadReplyContext: { skipReason: () => 'not a reply' },
    });

    await pipeline.run(rawMessage());

    expect(order).not.toContain('loadReplyContext');
    expect(
      debugEvents().filter((line) => line.event === 'pipeline_node_skipped'),
    ).toEqual([
      {
        event: 'pipeline_node_skipped',
        node: 'loadReplyContext',
        reason: 'not a reply',
        rawMessageId: 'raw-1',
      },
    ]);
  });

  it('logs every routing decision at debug', async () => {
    const { pipeline, debugEvents } = harness({
      linkClaims: {
        effect: (state) => {
          state.decision.deterministicFinalizationEligible = true;
        },
      },
    });

    await pipeline.run(rawMessage());

    expect(
      debugEvents()
        .filter((line) => line.event === 'pipeline_route')
        .map((line) => `${String(line.from)}:${String(line.route)}`),
    ).toEqual(['auditContract:contractFinalized', 'classify:settled']);
  });

  it('evaluates each guard on the state the earlier nodes produced', async () => {
    const { pipeline, order } = harness({
      linkClaims: {
        effect: (state) => {
          state.llm.skipReason = LlmSkipReason.AI_DISABLED;
        },
      },
      classify: {
        skipReason: (state) =>
          state.llm.skipReason === LlmSkipReason.AI_DISABLED
            ? 'ai disabled'
            : null,
      },
    });

    await pipeline.run(rawMessage());

    expect(order).toContain('linkClaims');
    expect(order).not.toContain('classify');
    expect(order).toContain('validate');
  });

  it('throws LlmUnavailableError when the LLM was needed and did not answer', async () => {
    const { pipeline } = harness({
      llmClaimLinking: {
        effect: (state) => {
          state.llm.skipReason = LlmSkipReason.AI_BUDGET_EXCEEDED;
        },
      },
    });

    const error = await pipeline.run(rawMessage()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect((error as LlmUnavailableError).reason).toBe(
      LlmSkipReason.AI_BUDGET_EXCEEDED,
    );
  });

  it('finishes without the LLM when the skip is not retryable', async () => {
    const { pipeline } = harness({
      llmClaimLinking: {
        effect: (state) => {
          state.llm.skipReason = LlmSkipReason.AI_DISABLED;
        },
      },
    });

    const state = await pipeline.run(rawMessage());

    expect(state.llm.skipReason).toBe(LlmSkipReason.AI_DISABLED);
  });

  it('propagates a node failure unchanged', async () => {
    const failure = new Error('validation failed');
    const { pipeline } = harness({
      validate: {
        effect: () => {
          throw failure;
        },
      },
    });

    await expect(pipeline.run(rawMessage())).rejects.toBe(failure);
  });
});
