import { isAbsolute, resolve } from 'node:path';

/**
 * Backend package root: `src/common` under ts-node and jest, `dist/common`
 * in the compiled build, so the same relative hop works in both layouts and
 * does not depend on the process working directory.
 */
export const BACKEND_ROOT = resolve(__dirname, '../..');

/**
 * A configured path: absolute paths stay, relative ones resolve against the
 * backend root (not the working directory), like `SEED_DIR` and
 * `LOG_FILE_PATH`.
 */
export function resolveBackendPath(path: string): string {
  return isAbsolute(path) ? path : resolve(BACKEND_ROOT, path);
}
