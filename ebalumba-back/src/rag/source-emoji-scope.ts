import type { VerifiedExperienceHit } from './verified-experience-hit';

export const SOURCE_EMOJI_SCOPE_MISMATCH = 'SOURCE_EMOJI_SCOPE_MISMATCH';
export const SOURCE_EMOJI_NAMESPACE_UNAVAILABLE =
  'SOURCE_EMOJI_NAMESPACE_UNAVAILABLE';

/**
 * How a query with source-scoped emoji is matched to neighbours. Runtime uses
 * EXACT_SIGNATURE only; the other modes exist for the offline what-if eval.
 */
export type EmojiScopeMode =
  | 'EXACT_SIGNATURE'
  | 'NAMESPACE_ONLY'
  | 'NAMESPACE_TOKEN_OVERLAP'
  | 'NAMESPACE_TOKEN_SET_EQUAL'
  | 'NONE';

export const RUNTIME_EMOJI_SCOPE_MODE: EmojiScopeMode = 'EXACT_SIGNATURE';

export interface EmojiScopeQuery {
  sourceNamespace: string | null;
  sourceEmojiSignature: string;
  sourceEmojiTokens?: readonly string[];
}

export interface EmojiScopeCandidate {
  sourceNamespace?: string | null;
  sourceEmojiSignature?: string | null;
  sourceEmojiTokens?: readonly string[] | null;
}

/** Whether a neighbour is in scope for an emoji query under `mode`. */
export function emojiScopeMatches(
  mode: EmojiScopeMode,
  query: EmojiScopeQuery,
  candidate: EmojiScopeCandidate,
): boolean {
  if (mode === 'NONE') {
    return true;
  }
  if (candidate.sourceNamespace !== query.sourceNamespace) {
    return false;
  }
  if (mode === 'NAMESPACE_ONLY') {
    return true;
  }
  if (mode === 'EXACT_SIGNATURE') {
    return candidate.sourceEmojiSignature === query.sourceEmojiSignature;
  }
  const queryTokens = new Set(query.sourceEmojiTokens ?? []);
  const candidateTokens = new Set(candidate.sourceEmojiTokens ?? []);
  if (mode === 'NAMESPACE_TOKEN_OVERLAP') {
    return [...candidateTokens].some((token) => queryTokens.has(token));
  }
  return (
    queryTokens.size === candidateTokens.size &&
    [...queryTokens].every((token) => candidateTokens.has(token))
  );
}

export function applySourceEmojiScope(input: {
  hits: VerifiedExperienceHit[];
  sourceNamespace: string | null;
  sourceEmojiSignature: string;
  sourceEmojiTokens?: readonly string[];
  emojiPresent: boolean;
  mode?: EmojiScopeMode;
}): { hits: VerifiedExperienceHit[]; reasons: string[] } {
  const mode = input.mode ?? RUNTIME_EMOJI_SCOPE_MODE;
  if (!input.emojiPresent || mode === 'NONE') {
    return { hits: input.hits, reasons: [] };
  }
  if (!input.sourceNamespace) {
    return { hits: [], reasons: [SOURCE_EMOJI_NAMESPACE_UNAVAILABLE] };
  }
  const query = {
    sourceNamespace: input.sourceNamespace,
    sourceEmojiSignature: input.sourceEmojiSignature,
    sourceEmojiTokens: input.sourceEmojiTokens,
  };
  const compatible = input.hits.filter((hit) =>
    emojiScopeMatches(mode, query, hit.provenance),
  );
  if (compatible.length === 0 && input.hits.length > 0) {
    return { hits: [], reasons: [SOURCE_EMOJI_SCOPE_MISMATCH] };
  }
  return { hits: compatible, reasons: [] };
}
