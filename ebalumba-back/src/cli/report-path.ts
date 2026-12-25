import { join } from 'path';
import { BACKEND_ROOT } from '../common/backend-root';

/** The `reports/` folder of `root`, the backend root unless given. */
export function reportsDir(root: string = BACKEND_ROOT): string {
  return join(root, 'reports');
}

/**
 * `<root>/reports/<prefix>-<UTC stamp>.json`, the default output of the CLI
 * commands that write one report per run. `root` is the backend root unless
 * given (specs pass a scratch folder), so the report lands in the same
 * `reports/` folder whatever the working directory. The stamp is the ISO
 * instant without separators (`20261026T143000Z`), so the files sort by time.
 */
export function timestampedReportPath(
  prefix: string,
  now: Date,
  root: string = BACKEND_ROOT,
): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  return join(reportsDir(root), `${prefix}-${stamp}.json`);
}
