import { DataSource } from 'typeorm';
import { loadEnvFileIfPresent } from '../common/config/load-env-file';
import {
  postgresConnectionFromEnv,
  postgresDataSourceOptions,
} from './database-options';

/**
 * Entry point of the TypeORM CLI: `npm run migration:*` (ts-node over `src`)
 * and, inside the image, `npm run migration:*:prod` over the compiled
 * `dist/database/data-source.js`. The connection comes from the validated
 * `POSTGRES_*` variables, with `./.env` merged in when present. The CLI
 * prints schema output too (pending/applied lists of `migration:show`).
 */
loadEnvFileIfPresent();

export default new DataSource({
  ...postgresDataSourceOptions(
    postgresConnectionFromEnv(),
    'ebalumba-migrations',
  ),
  logger: 'simple-console',
  logging: ['error', 'warn', 'schema', 'migration'],
});
