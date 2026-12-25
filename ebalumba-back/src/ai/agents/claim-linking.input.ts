import type { ProcessingState } from '../../processing/state/processing-state';
import { toLlmReplyContextChain } from '../../processing/reply-context-chain';
import type { ClaimLinkingInput } from '../prompts/claim-linking.prompt';

interface AmbiguousCandidate {
  regionId: string;
  regionName: string;
  regionType: string;
  stateName: string | null;
}

export function buildClaimLinkingInput(
  state: ProcessingState,
  allowedRegionIdsList: string[],
): ClaimLinkingInput {
  return {
    currentMessage: {
      text: state.message.raw.text,
      publishedAt: toIsoDate(state.message.raw.publishedAt),
    },
    replyContextChain: toLlmReplyContextChain(state.reply.chain),
    trustedContext: {
      defaultRegionId: state.message.defaultRegionId,
      sourceId: state.message.raw.sourceId,
      threatMentions: state.extraction.threatMentions.map((mention) => ({
        text: mention.text,
        start: mention.start,
        end: mention.end,
        kind: mention.kind,
        action: mention.action,
        threatType: mention.threatType,
        infoHorizon: mention.infoHorizon,
        scopeHint: mention.scopeHint,
        mentionedModels: mention.mentionedModels,
      })),
      locationMentions: state.extraction.locationMentions.map((mention) => ({
        text: mention.text,
        start: mention.start,
        end: mention.end,
        resolvedRegionId: mention.resolvedHit?.region.id ?? null,
        role: mention.role ?? null,
        candidates: mention.candidates.map((hit) => ({
          regionId: hit.region.id,
          regionName: hit.region.name,
          regionType: hit.region.type,
          stateName: hit.state?.name ?? null,
        })),
      })),
      allowedRegionIds: [...allowedRegionIdsList].sort(),
      ambiguousLocationCandidates: ambiguousLocationCandidates(state),
      sourceEmoji: {
        sourceNamespace: state.normalization.sourceNamespace,
        present: state.normalization.symbolMentions.length > 0,
        sourceEmojiTokens: state.normalization.sourceEmojiTokens,
      },
    },
  };
}

function ambiguousLocationCandidates(state: ProcessingState) {
  const byPhrase = new Map<string, AmbiguousCandidate[]>();
  for (const hit of state.location.ambiguousHits) {
    const list = byPhrase.get(hit.normalizedPhrase) ?? [];
    list.push({
      regionId: hit.region.id,
      regionName: hit.region.name,
      regionType: hit.region.type,
      stateName: hit.state?.name ?? null,
    });
    byPhrase.set(hit.normalizedPhrase, list);
  }
  return [...byPhrase.entries()]
    .map(([normalizedPhrase, candidates]) => ({
      normalizedPhrase,
      candidates: [...candidates].sort((left, right) =>
        left.regionId.localeCompare(right.regionId),
      ),
    }))
    .sort((left, right) =>
      left.normalizedPhrase.localeCompare(right.normalizedPhrase),
    );
}

function toIsoDate(value: Date | string | null | undefined): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}
