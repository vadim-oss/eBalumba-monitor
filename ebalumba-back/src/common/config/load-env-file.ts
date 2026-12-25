import { existsSync } from 'fs';

/**
 * Merges `./.env` into `process.env` for ts-node CLIs that run outside Nest's
 * `ConfigModule`. Variables already set in the environment win.
 */
export function loadEnvFileIfPresent(path = '.env'): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}
