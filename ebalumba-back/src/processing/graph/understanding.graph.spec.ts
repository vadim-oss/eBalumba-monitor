import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import {
  LocationMentionRole,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { RagShadowGateDecision } from '../../common/enums/rag.enums';
import { AMBIGUITY_AGENT_CLAIMS_REASON } from '../claims/deterministic-claim-gate';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { PipelineNode } from '../nodes/pipeline-node';
import { ProcessingState } from '../state/processing-state';
import {
  UNDERSTANDING_GRAPH_LISTENER,
  UNDERSTANDING_RECURSION_LIMIT,
  type UnderstandingGraphListener,
  buildUnderstandingGraph,
} from './understanding.graph';
import {
  UNDERSTANDING_NODE_KEYS,
  type UnderstandingNodeKey,
  type UnderstandingNodes,
} from './understanding-node-keys';

type Effects = Partial<
  Record<UnderstandingNodeKey, (state: ProcessingState) => void>
>;

/** Stub nodes that always run, record their key and apply an optional effect. */
function stubNodes(effects: Effects = {}) {
  const visited: UnderstandingNodeKey[] = [];
  const nodes = Object.fromEntries(
    UNDERSTANDING_NODE_KEYS.map((key): [UnderstandingNodeKey, PipelineNode] => [
      key,
      {
        name: key,
        shouldRun: () => true,
        execute: (state) => {
          visited.push(key);
          effects[key]?.(state);
          return Promise.resolve(state);
        },
      },
    ]),
  ) as Record<UnderstandingNodeKey, PipelineNode>;
  return { nodes: nodes as UnderstandingNodes, visited };
}

async function run(effects: Effects = {}) {
  const { nodes, visited } = stubNodes(effects);
  const routes: string[] = [];
  const listener: UnderstandingGraphListener = {
    nodeSkipped: () => undefined,
    routed: ({ from, route }) => routes.push(`${from}:${route}`),
  };
  const { state } = await buildUnderstandingGraph(nodes).invoke(
    { state: new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage) },
    {
      recursionLimit: UNDERSTANDING_RECURSION_LIMIT,
      configurable: { [UNDERSTANDING_GRAPH_LISTENER]: listener },
    },
  );
  return { state, visited, routes };
}

const DETERMINISTIC_PREFIX: UnderstandingNodeKey[] = [
  'normalize',
  'semantics',
  'loadReplyContext',
  'extract',
  'lookupAliases',
  'resolveLocation',
  'matchContract',
  'linkClaims',
  'auditContract',
];

const unplacedTornado = {
  index: 0,
  kind: SignalKind.THREAT,
  action: ThreatAction.START,
  threatType: ThreatType.STORM_TORNADO,
  location: {
    countryId: null,
    stateId: null,
    communityId: null,
    settlementId: null,
  },
  locationMention: {
    text: 'Millbrook',
    start: 20,
    end: 29,
    role: LocationMentionRole.TARGET,
  },
} as unknown as ResolvedClaim;

describe('understanding graph routing', () => {
  it('runs the open path in order: Local RAG, then the LLM, no agent', async () => {
    const { visited, routes } = await run();

    expect(visited).toEqual([
      ...DETERMINISTIC_PREFIX,
      'localRag',
      'llmClaimLinking',
      'classify',
      'confidence',
      'validate',
    ]);
    expect(routes).toEqual([
      'auditContract:open',
      'localRag:needsLlm',
      'classify:settled',
    ]);
  });

  it('records the wall time of every visited node under its graph key', async () => {
    const { state, visited } = await run();

    expect(state.timing.nodeDurations.map((entry) => entry.node)).toEqual(
      visited,
    );
    for (const entry of state.timing.nodeDurations) {
      expect(entry.ms).toBeGreaterThanOrEqual(0);
    }
  });

  it('skips the LLM when Local RAG resolved the claims', async () => {
    const { visited, routes } = await run({
      localRag: (state) => {
        state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
        state.rag.decision = RagShadowGateDecision.ACCEPTED_ACTIONABLE;
      },
    });

    expect(visited).toEqual([
      ...DETERMINISTIC_PREFIX,
      'localRag',
      'classify',
      'confidence',
      'validate',
    ]);
    expect(routes).toContain('localRag:localRagAccepted');
  });

  it('skips the LLM on an accepted non-actionable Local RAG decision', async () => {
    const { visited } = await run({
      localRag: (state) => {
        state.rag.decision = RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE;
      },
    });

    expect(visited).not.toContain('llmClaimLinking');
  });

  it('skips Local RAG and the LLM for a trusted contract finalization', async () => {
    const { visited, routes } = await run({
      linkClaims: (state) => {
        state.decision.deterministicFinalizationEligible = true;
        state.decision.resolutionMethod = ResolutionMethod.RULE;
      },
    });

    expect(visited).toEqual([
      ...DETERMINISTIC_PREFIX,
      'classify',
      'confidence',
      'validate',
    ]);
    expect(routes).toContain('auditContract:contractFinalized');
  });

  it('skips Local RAG and the LLM for a deterministic claim finalization', async () => {
    const { visited, routes } = await run({
      linkClaims: (state) => {
        state.decision.deterministicFinalizationEligible = true;
        state.decision.resolutionMethod = ResolutionMethod.DETERMINISTIC;
      },
    });

    expect(visited).toEqual([
      ...DETERMINISTIC_PREFIX,
      'classify',
      'confidence',
      'validate',
    ]);
    expect(routes).toContain('auditContract:deterministicFinalized');
  });

  it('routes a claim waiting on a top-tier location tie to the agent', async () => {
    const { visited, routes } = await run({
      resolveLocation: (state) => {
        state.location.ambiguousHits = [
          { normalizedPhrase: 'millbrook' } as IndexedLocationPhrase,
        ];
      },
      linkClaims: (state) => {
        state.claims.resolved = [unplacedTornado];
      },
    });

    // The longest path: every node once, within the recursion limit.
    expect(visited).toEqual([...UNDERSTANDING_NODE_KEYS]);
    expect(routes).toContain('classify:ambiguous');
  });

  it('sends tie-only deterministic claims straight to the agent', async () => {
    const { visited, routes } = await run({
      linkClaims: (state) => {
        state.claims.resolved = [unplacedTornado];
        state.claims.linkReason = AMBIGUITY_AGENT_CLAIMS_REASON;
        state.decision.resolutionMethod = ResolutionMethod.DETERMINISTIC;
      },
    });

    expect(visited).toEqual([
      ...DETERMINISTIC_PREFIX,
      'ambiguityAgent',
      'confidence',
      'validate',
    ]);
    expect(routes).toEqual(['auditContract:ambiguityOnly']);
  });

  it('keeps finalized claims off the tie-only branch', async () => {
    const { routes } = await run({
      linkClaims: (state) => {
        state.claims.linkReason = AMBIGUITY_AGENT_CLAIMS_REASON;
        state.decision.deterministicFinalizationEligible = true;
        state.decision.resolutionMethod = ResolutionMethod.DETERMINISTIC;
      },
    });

    expect(routes).toContain('auditContract:deterministicFinalized');
  });

  it('keeps an ambiguous place away from the agent once the LLM ran', async () => {
    const { visited } = await run({
      resolveLocation: (state) => {
        state.location.ambiguousHits = [
          { normalizedPhrase: 'millbrook' } as IndexedLocationPhrase,
        ];
      },
      linkClaims: (state) => {
        state.claims.resolved = [unplacedTornado];
      },
      llmClaimLinking: (state) => {
        state.llm.claimLinkingInvoked = true;
      },
    });

    expect(visited).not.toContain('ambiguityAgent');
  });

  it('reports a node precondition skip to the listener', async () => {
    const { nodes, visited } = stubNodes();
    const guarded: UnderstandingNodes = {
      ...nodes,
      llmClaimLinking: {
        ...nodes.llmClaimLinking,
        shouldRun: () => false,
        skipReason: () => 'claims complete without the LLM',
      },
    };
    const nodeSkipped = jest.fn();

    await buildUnderstandingGraph(guarded).invoke(
      { state: new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage) },
      {
        configurable: {
          [UNDERSTANDING_GRAPH_LISTENER]: { nodeSkipped, routed: jest.fn() },
        },
      },
    );

    expect(visited).not.toContain('llmClaimLinking');
    expect(nodeSkipped).toHaveBeenCalledTimes(1);
    expect(nodeSkipped).toHaveBeenCalledWith(
      expect.objectContaining({
        node: 'llmClaimLinking',
        reason: 'claims complete without the LLM',
      }),
    );
  });
});
