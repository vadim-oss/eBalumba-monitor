import type { Provider, Type } from '@nestjs/common';
import {
  UNDERSTANDING_NODE_KEYS,
  type UnderstandingNodeKey,
  type UnderstandingNodes,
} from './graph/understanding-node-keys';
import { AmbiguityResolutionNode } from './nodes/ambiguity-resolution.node';
import { AuditContractNode } from './nodes/audit-contract.node';
import { CalculateConfidenceNode } from './nodes/calculate-confidence.node';
import { ClaimLinkingNode } from './nodes/claim-linking.node';
import { ClassifyThreatNode } from './nodes/classify-threat.node';

import { DeterministicExtractionNode } from './nodes/deterministic-extraction.node';
import { LinkClaimsNode } from './nodes/link-claims.node';
import { LoadReplyContextNode } from './nodes/load-reply-context.node';
import { LocalRagResolutionNode } from './nodes/local-rag-resolution.node';
import { LookupAliasesNode } from './nodes/lookup-aliases.node';
import { MatchContractNode } from './nodes/match-contract.node';
import { MessageSemanticsNode } from './nodes/message-semantics.node';
import { NormalizeMessageNode } from './nodes/normalize-message.node';
import type { PipelineNode } from './nodes/pipeline-node';
import { ResolveLocationNode } from './nodes/resolve-location.node';
import { ValidateNode } from './nodes/validate.node';

/** Injection token of the understanding nodes, keyed by graph node. */
export const UNDERSTANDING_NODES = Symbol('UNDERSTANDING_NODES');

/** The Nest provider class behind each understanding graph node. */
export const UNDERSTANDING_NODE_CLASSES: Readonly<
  Record<UnderstandingNodeKey, Type<PipelineNode>>
> = {
  normalize: NormalizeMessageNode,
  semantics: MessageSemanticsNode,

  loadReplyContext: LoadReplyContextNode,
  extract: DeterministicExtractionNode,
  lookupAliases: LookupAliasesNode,
  resolveLocation: ResolveLocationNode,
  matchContract: MatchContractNode,
  linkClaims: LinkClaimsNode,
  auditContract: AuditContractNode,
  localRag: LocalRagResolutionNode,
  llmClaimLinking: ClaimLinkingNode,
  classify: ClassifyThreatNode,
  ambiguityAgent: AmbiguityResolutionNode,
  confidence: CalculateConfidenceNode,
  validate: ValidateNode,
};

const NODE_CLASS_LIST = UNDERSTANDING_NODE_KEYS.map(
  (key) => UNDERSTANDING_NODE_CLASSES[key],
);

/**
 * Provides every node class and, under `UNDERSTANDING_NODES`, the instances
 * keyed by graph node.
 */
export const understandingNodeProviders: Provider[] = [
  ...NODE_CLASS_LIST,
  {
    provide: UNDERSTANDING_NODES,
    useFactory: (...nodes: PipelineNode[]): UnderstandingNodes =>
      Object.fromEntries(
        UNDERSTANDING_NODE_KEYS.map((key, index) => [key, nodes[index]]),
      ) as Record<UnderstandingNodeKey, PipelineNode>,
    inject: NODE_CLASS_LIST,
  },
];
