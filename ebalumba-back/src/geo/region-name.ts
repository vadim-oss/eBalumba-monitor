const APOSTROPHE_VARIANTS = /['`’ʼ＇]/gu;

/** Folds typographic apostrophes into ASCII `'`. */
export function normalizeApostrophes(value: string): string {
  return value.replace(APOSTROPHE_VARIANTS, "'");
}

/**
 * Comparison form of a region or place name: NFC, ASCII apostrophes, lower
 * case, single spaces, trimmed. Names are compared as written; there is no
 * inflection handling.
 */
export function normalizeRegionName(value: string): string {
  return normalizeApostrophes(value.normalize('NFC'))
    .toLocaleLowerCase('en')
    .replace(/\s+/gu, ' ')
    .trim();
}
