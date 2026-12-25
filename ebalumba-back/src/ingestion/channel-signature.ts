/**
 * Channel signatures: many channels append a signature to their posts
 * (`🌩 Northfield Watch`, `Subscribe | Send us a tip`), often by an edit
 * seconds after posting. An edit that only adds or changes the signature
 * does not change what the message says.
 */

/** Line ends and the emoji variation selector differ between clients. */
function normalize(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\uFE0F/gu, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

/**
 * The text without the channel signatures at its end (repeatedly, each one
 * on its own line or lines), normalized for comparison.
 */
export function stripSignatures(
  text: string,
  signatures: readonly string[],
): string {
  const known = signatures.map(normalize).filter((item) => item.length > 0);
  let rest = normalize(text);
  let stripped = true;
  while (stripped && rest.length > 0) {
    stripped = false;
    for (const signature of known) {
      if (rest === signature || rest.endsWith(`\n${signature}`)) {
        rest = normalize(rest.slice(0, rest.length - signature.length));
        stripped = true;
      }
    }
  }
  return rest;
}

/** The texts differ only by the channel signatures at their ends. */
export function isSignatureOnlyEdit(
  previousText: string,
  nextText: string,
  signatures: readonly string[],
): boolean {
  if (
    signatures.length === 0 ||
    normalize(previousText) === normalize(nextText)
  ) {
    return false;
  }
  return (
    stripSignatures(previousText, signatures) ===
    stripSignatures(nextText, signatures)
  );
}
