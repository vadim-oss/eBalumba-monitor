/**
 * E5 models are trained with `passage: ` on stored texts and `query: ` on
 * search texts; other models (MiniLM, OpenAI `text-embedding-3-*`) get the
 * text unchanged. A model counts as E5 when one segment of its id is `e5`,
 * as in `Xenova/multilingual-e5-small` or `intfloat/e5-base-v2`.
 */
export function isE5Model(model: string): boolean {
  return /(^|[/_-])e5([/_-]|$)/i.test(model.trim());
}

export function applyE5DocumentPrefix(model: string, text: string): string {
  return isE5Model(model) ? `passage: ${text}` : text;
}

export function applyE5QueryPrefix(model: string, text: string): string {
  return isE5Model(model) ? `query: ${text}` : text;
}
