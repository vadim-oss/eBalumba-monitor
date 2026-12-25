import type { ProcessingState } from '../state/processing-state';
import { extractSymbolMentions, semanticTextFromSymbols } from './source-emoji';
import {
  resolveSourceNamespace,
  telegramChannelIdentityFromPayload,
} from './source-namespace';

export function assignMessageSemantics(
  state: ProcessingState,
  input: {
    payload: unknown;
    externalId: string | null;
  },
): void {
  const sourceNamespace = resolveSourceNamespace({
    channelIdentity: telegramChannelIdentityFromPayload(input.payload),
    externalId: input.externalId,
  });
  state.normalization.sourceNamespace = sourceNamespace;
  state.normalization.symbolMentions = sourceNamespace
    ? extractSymbolMentions(state.normalization.text, sourceNamespace)
    : [];
  state.normalization.semanticText = semanticTextFromSymbols(
    state.normalization.text,
    state.normalization.symbolMentions,
  );
  state.normalization.sourceEmojiTokens = [
    ...new Set(state.normalization.symbolMentions.map((item) => item.token)),
  ].sort();
}
