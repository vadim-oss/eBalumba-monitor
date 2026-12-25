'use strict';

/**
 * Runs *.gemini.integration.spec.ts in a child process with AI_GEMINI_INTEGRATION_TEST=true.
 * The flag is not written back to the parent shell, so a later `npm test` stays offline.
 * Exits 1 before Jest starts when AI_GEMINI_API_KEY is missing (see
 * gemini-test-preflight.cjs).
 */
process.env.AI_GEMINI_INTEGRATION_TEST = 'true';

const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { requireGeminiKey } = require('./gemini-test-preflight.cjs');

requireGeminiKey('npm run test:integration');

const result = spawnSync(
  process.execPath,
  [
    require.resolve('jest/bin/jest'),
    '--runInBand',
    '--testPathPatterns=gemini\\.integration\\.spec\\.ts',
    ...process.argv.slice(2),
  ],
  {
    cwd: resolve(__dirname, '..'),
    env: process.env,
    stdio: 'inherit',
  },
);

process.exit(result.status === null ? 1 : result.status);
