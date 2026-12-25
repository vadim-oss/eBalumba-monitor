import type { LocalResolutionQuery } from '../../rag/local-resolution-core';

/** `RagLocalResolutionService.queryFromState` stub for a message without source emoji. */
export function emptyRagQuery(): Pick<
  LocalResolutionQuery,
  'sourceEmojiTokens'
> {
  return { sourceEmojiTokens: [] };
}
