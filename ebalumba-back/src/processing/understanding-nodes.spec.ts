import type { FactoryProvider } from '@nestjs/common';
import { UNDERSTANDING_NODE_KEYS } from './graph/understanding-node-keys';
import type { PipelineNode } from './nodes/pipeline-node';
import {
  UNDERSTANDING_NODES,
  UNDERSTANDING_NODE_CLASSES,
  understandingNodeProviders,
} from './understanding-nodes';

describe('understanding nodes', () => {
  it('maps every graph node to its node class', () => {
    expect(
      Object.fromEntries(
        UNDERSTANDING_NODE_KEYS.map((key) => [
          key,
          UNDERSTANDING_NODE_CLASSES[key].name,
        ]),
      ),
    ).toEqual({
      normalize: 'NormalizeMessageNode',
      semantics: 'MessageSemanticsNode',
      loadReplyContext: 'LoadReplyContextNode',
      extract: 'DeterministicExtractionNode',
      lookupAliases: 'LookupAliasesNode',
      resolveLocation: 'ResolveLocationNode',
      matchContract: 'MatchContractNode',
      linkClaims: 'LinkClaimsNode',
      auditContract: 'AuditContractNode',
      localRag: 'LocalRagResolutionNode',
      llmClaimLinking: 'ClaimLinkingNode',
      classify: 'ClassifyThreatNode',
      ambiguityAgent: 'AmbiguityResolutionNode',
      confidence: 'CalculateConfidenceNode',
      validate: 'ValidateNode',
    });
  });

  it('names every node after its graph key', () => {
    const names = Object.fromEntries(
      UNDERSTANDING_NODE_KEYS.map((key) => {
        const NodeClass = UNDERSTANDING_NODE_CLASSES[
          key
        ] as new () => PipelineNode;
        return [key, new NodeClass().name];
      }),
    );

    expect(names).toEqual(
      Object.fromEntries(UNDERSTANDING_NODE_KEYS.map((key) => [key, key])),
    );
  });

  it('provides the node instances under UNDERSTANDING_NODES keyed by graph node', () => {
    const provider = understandingNodeProviders.find(
      (item): item is FactoryProvider =>
        typeof item === 'object' &&
        'provide' in item &&
        item.provide === UNDERSTANDING_NODES,
    );
    const classes = UNDERSTANDING_NODE_KEYS.map(
      (key) => UNDERSTANDING_NODE_CLASSES[key],
    );
    const instances = classes.map((type) => ({ type }));

    expect(provider?.inject).toEqual(classes);
    expect(provider?.useFactory(...instances)).toEqual(
      Object.fromEntries(
        UNDERSTANDING_NODE_KEYS.map((key, index) => [key, instances[index]]),
      ),
    );
  });
});
