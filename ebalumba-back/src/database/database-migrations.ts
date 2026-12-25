import { InitialSchema1791412305082 } from './migrations/1791412305082-InitialSchema';

/**
 * Every migration, in the order it is applied. `npm run migration:generate --
 * src/database/migrations/<Name>` writes a new `<timestamp>-<Name>.ts` into
 * `./migrations`, which must then be appended here
 * (`database-migrations.spec.ts` fails otherwise).
 */
export const DATABASE_MIGRATIONS = [InitialSchema1791412305082] as const;
