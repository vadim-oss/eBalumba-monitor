'use strict';

/**
 * Runs scripts/run-embedding-integration-smoke.ts: the real local embedding
 * model through LocalTransformersEmbeddingProvider (downloads it into the
 * embedding cache on the first run). The model is an ES module loaded with a
 * dynamic import, which needs --experimental-vm-modules under ts-node and
 * cannot run inside Jest's CommonJS runtime, so this suite is a script, not
 * a spec, and runs only when this runner is called.
 */
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const result = spawnSync(
  process.execPath,
  [
    '--experimental-vm-modules',
    require.resolve('ts-node/dist/bin.js'),
    resolve(__dirname, 'run-embedding-integration-smoke.ts'),
    ...process.argv.slice(2),
  ],
  {
    cwd: resolve(__dirname, '..'),
    env: process.env,
    stdio: 'inherit',
  },
);

process.exit(result.status === null ? 1 : result.status);
