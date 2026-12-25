'use strict';

/**
 * Preflight of the opt-in Gemini suites (`npm run test:integration`,
 * `npm run test:live-eval`): stops with exit code 1 when the shell exports
 * no AI_GEMINI_API_KEY, because every gated suite would otherwise skip and
 * Jest would exit 0 having tested nothing. Like the other runners it reads
 * the shell environment only, never a `.env` file.
 */
function requireGeminiKey(command) {
  if ((process.env.AI_GEMINI_API_KEY ?? '').trim().length > 0) {
    return;
  }
  console.error(
    `${command}: AI_GEMINI_API_KEY is not set in the shell; without it every suite of this run would be skipped.`,
  );
  process.exit(1);
}

module.exports = { requireGeminiKey };
