import { Logger } from '@nestjs/common';
import type { InfoAggregationService } from '../../threat/info-aggregation.service';
import { DownstreamPublisher } from '../downstream-publisher';
import { AuditContractNode } from '../nodes/audit-contract.node';
import type { LookupAliasesNode } from '../nodes/lookup-aliases.node';
import { LoadReplyContextNode } from '../nodes/load-reply-context.node';
import { MatchContractNode } from '../nodes/match-contract.node';
import { MessageSemanticsNode } from '../nodes/message-semantics.node';
import type { PipelineNode } from '../nodes/pipeline-node';
import type { RawMessageContextService } from '../raw-message-context.service';
import type { MessageStructureMatchingService } from '../contracts/message-structure-matching.service';
import { RetractionCoordinator } from '../retraction-coordinator';
import { buildProcessingLockForSpecs } from './processing-lock.fixture';
import type { ProcessingState } from '../state/processing-state';
import { ThreatGraph } from '../threat.graph';
import { buildUnderstandingGraph } from '../graph/understanding.graph';
import type { UnderstandingNodes } from '../graph/understanding-node-keys';
import { UnderstandingPipeline } from '../understanding.pipeline';

/**
 * Collaborators of a `ThreatGraph` and its parts, keyed by the constructor
 * parameter names (`normalize`, `signals`, `aggregation`, `sse`,
 * `rawMessages`, ...). Specs pass partial mocks for what they exercise.
 * `logger` receives the log lines of every Nest `Logger` (the facade, its
 * parts and the nodes), so a spec can assert on log lines wherever they come
 * from (`debug` defaults to a no-op). Without a `processingLock` part the
 * graph uses an in-process processing lock.
 */
export type ThreatGraphParts = Record<string, unknown>;

const NO_INFO_AGGREGATION = {
  aggregate: () => Promise.resolve([]),
  retractFromRawMessage: () => Promise.resolve([]),
};

const SKIPPED_LOCAL_RAG = {
  execute: (state: ProcessingState) => Promise.resolve(state),
};

const NO_UNKNOWN_TERMS = {
  recordFromState: () => Promise.resolve(),
};

type NodeStandIn = Partial<PipelineNode> & {
  execute: (state: ProcessingState) => unknown;
};

/**
 * Accepts a real node or a stand-in with only `execute`: a stand-in always
 * runs and is named after its part. A part the spec omitted fails only when
 * the pipeline reaches it.
 */
function asNode(name: string, node: NodeStandIn | undefined): PipelineNode {
  if (!node) {
    return {
      name,
      shouldRun: () => true,
      execute: () => Promise.reject(new Error(`part ${name} not provided`)),
    };
  }
  if (typeof node.shouldRun === 'function') {
    return node as PipelineNode;
  }
  return {
    name,
    shouldRun: () => true,
    execute: async (state) => await node.execute(state),
  };
}

/** Contract matching when the spec gives no `structureMatching` part. */
const NO_CONTRACT_MATCHING: PipelineNode = {
  name: 'matchContract',
  shouldRun: () => true,
  execute: (state) => Promise.resolve(state),
};

/**
 * The understanding nodes keyed by graph node. A node part is named after
 * its graph key (`extract`, `localRag`, `llmClaimLinking`, ...); reply
 * context loading and contract matching are real nodes over the
 * `rawMessageContext` / `lookupAliases` and `structureMatching` parts
 * (without that part the contract step passes the state through).
 */
function understandingNodesFromParts(
  part: <T>(name: string, fallback?: unknown) => T,
): UnderstandingNodes {
  const node = (name: string, fallback?: unknown) =>
    asNode(name, part<NodeStandIn | undefined>(name, fallback));
  const structureMatching = part<MessageStructureMatchingService | undefined>(
    'structureMatching',
  );
  return {
    normalize: node('normalize'),
    semantics: new MessageSemanticsNode(),
    loadReplyContext: new LoadReplyContextNode(
      part<RawMessageContextService>('rawMessageContext'),
      part<LookupAliasesNode>('lookupAliases'),
    ),
    extract: node('extract'),
    lookupAliases: node('lookupAliases'),
    resolveLocation: node('resolveLocation'),
    matchContract: structureMatching
      ? new MatchContractNode(structureMatching)
      : NO_CONTRACT_MATCHING,
    linkClaims: node('linkClaims'),
    auditContract: new AuditContractNode(),
    localRag: node('localRag', SKIPPED_LOCAL_RAG),
    llmClaimLinking: node('llmClaimLinking'),
    classify: node('classify'),
    ambiguityAgent: node('ambiguityAgent'),
    confidence: node('confidence'),
    validate: node('validate'),
  };
}

/**
 * Builds a real `ThreatGraph` over real `UnderstandingPipeline`,
 * `DownstreamPublisher` and `RetractionCoordinator` instances wired to the
 * given mocks. Parts a spec omits are `undefined`, except INFO aggregation,
 * Local RAG and unknown-term recording, which default to inert stand-ins (no
 * info items, no local resolution, nothing recorded).
 */
export function threatGraphFromParts(parts: ThreatGraphParts): ThreatGraph {
  const part = <T>(name: string, fallback?: unknown): T =>
    (parts[name] ?? fallback) as T;
  const infoAggregation = part<InfoAggregationService>(
    'infoAggregation',
    NO_INFO_AGGREGATION,
  );
  const pipeline = new UnderstandingPipeline(
    buildUnderstandingGraph(understandingNodesFromParts(part)),
    part('sources'),
  );
  const publisher = new DownstreamPublisher(
    part('signals'),
    part('aggregation'),
    infoAggregation,
    part('sse'),
    part('messageUnderstanding'),
    part('unknownTerms', NO_UNKNOWN_TERMS),
  );
  const retractions = new RetractionCoordinator(
    part('retraction'),
    infoAggregation,
    part('sse'),
  );
  const graph = new ThreatGraph(
    pipeline,
    publisher,
    retractions,
    part('messageUnderstanding'),
    part('rawMessages'),
    part('processingLock', buildProcessingLockForSpecs()),
  );
  if (parts.logger) {
    routeLogLines(parts.logger);
  }
  return graph;
}

type LogLevel = 'log' | 'error' | 'warn' | 'debug';
type LogLine = (message: unknown, ...rest: unknown[]) => void;

/** Sends each `Logger` level to the spec's mock, or drops it when absent. */
function routeLogLines(target: Partial<Record<LogLevel, LogLine>>): void {
  for (const level of ['log', 'error', 'warn', 'debug'] as const) {
    jest
      .spyOn(Logger.prototype, level)
      .mockImplementation((message: unknown, ...rest: unknown[]) => {
        target[level]?.(message, ...rest);
      });
  }
}
