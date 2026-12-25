'use strict';

/**
 * Runs test/*.e2e-spec.ts: the application in-process against PostgreSQL and
 * Redis (the demo scenario spec creates and drops its own `it_*` database).
 * Connection variables (POSTGRES_*, REDIS_*) come from the shell. Specs run
 * one at a time.
 */
process.env.E2E_DB = 'true';

const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const ROOT = resolve(__dirname, '..');
const result = spawnSync(
  process.execPath,
  [
    require.resolve('jest/bin/jest'),
    '--config',
    resolve(ROOT, 'test', 'jest-e2e.json'),
    '--runInBand',
    ...process.argv.slice(2),
  ],
  { cwd: ROOT, env: process.env, stdio: 'inherit' },
);

process.exit(result.status === null ? 1 : result.status);
