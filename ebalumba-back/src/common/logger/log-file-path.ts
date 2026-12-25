import { isAbsolute, resolve } from 'node:path';
import { BACKEND_ROOT } from '../backend-root';

/**
 * Where the rotated log copy goes. An empty `LOG_FILE_PATH` means stdout
 * only (`null`); a relative path resolves against the backend root, so
 * `./logs/backend.log` lands in the git-ignored `ebalumba-back/logs/`
 * whatever the working directory is.
 */
export function resolveLogFilePath(
  value: string | null | undefined,
  root: string = BACKEND_ROOT,
): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    return null;
  }
  return isAbsolute(trimmed) ? trimmed : resolve(root, trimmed);
}
