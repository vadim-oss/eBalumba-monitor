'use strict';

/**
 * Runs *.eval.spec.ts only when AI_LIVE_EVAL_ENABLED=true.
 * Ordinary `npm test` and `npm run test:integration` stay skipped/offline.
 * Exits 1 before Jest starts when AI_GEMINI_API_KEY is missing (see
 * gemini-test-preflight.cjs).
 */
process.env.AI_LIVE_EVAL_ENABLED = 'true';

const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { requireGeminiKey } = require('./gemini-test-preflight.cjs');

requireGeminiKey('npm run test:live-eval');

const result = spawnSync(
  process.execPath,
  [
    require.resolve('jest/bin/jest'),
    '--runInBand',
    '--testPathPatterns=\\.eval\\.spec\\.ts',
    ...process.argv.slice(2),
  ],
  {
    cwd: resolve(__dirname, '..'),
    env: process.env,
    stdio: 'inherit',
  },
);

process.exit(result.status === null ? 1 : result.status);
