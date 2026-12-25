import { createHash } from 'node:crypto';
import { DefaultNamingStrategy, type Table } from 'typeorm';

/** PostgreSQL truncates identifiers longer than this (NAMEDATALEN - 1). */
export const POSTGRES_MAX_IDENTIFIER_LENGTH = 63;

const HASH_LENGTH = 8;

function shortHash(input: string): string {
  return createHash('sha1').update(input).digest('hex').slice(0, HASH_LENGTH);
}

/**
 * Keeps a generated name within the PostgreSQL identifier limit: a long name
 * is cut and suffixed with a hash of the full name, so it stays unique,
 * deterministic and identical between the entity metadata and the database.
 */
export function boundedIdentifier(name: string): string {
  if (name.length <= POSTGRES_MAX_IDENTIFIER_LENGTH) {
    return name;
  }
  const head = name.slice(0, POSTGRES_MAX_IDENTIFIER_LENGTH - HASH_LENGTH - 1);
  return `${head}_${shortHash(name)}`;
}

/**
 * Constraint and index names in the PostgreSQL convention
 * (`<table>_pkey`, `<table>_<columns>_key`, `<table>_<columns>_fkey`,
 * `<table>_<columns>_idx`) instead of TypeORM's opaque `PK_<hash>` names, so
 * migrations, `\d` output and error messages read as plain SQL. Names are a
 * pure function of table and columns: the migration drift check depends on
 * the entity metadata producing exactly the names the migrations created.
 * Names given explicitly in the entities are used as they are.
 */
export class ReadableNamingStrategy extends DefaultNamingStrategy {
  /** One primary key per table, so the columns do not take part in the name. */
  primaryKeyName(tableOrName: Table | string, _columnNames?: string[]): string {
    return boundedIdentifier(`${this.getTableName(tableOrName)}_pkey`);
  }

  uniqueConstraintName(
    tableOrName: Table | string,
    columnNames: string[],
  ): string {
    return this.compose(tableOrName, columnNames, 'key');
  }

  relationConstraintName(
    tableOrName: Table | string,
    columnNames: string[],
    where?: string,
  ): string {
    return this.compose(tableOrName, columnNames, 'key', where);
  }

  foreignKeyName(tableOrName: Table | string, columnNames: string[]): string {
    return this.compose(tableOrName, columnNames, 'fkey');
  }

  indexName(
    tableOrName: Table | string,
    columnNames: string[],
    where?: string,
  ): string {
    return this.compose(tableOrName, columnNames, 'idx', where);
  }

  checkConstraintName(
    tableOrName: Table | string,
    expression: string,
    isEnum?: boolean,
  ): string {
    const table = this.getTableName(tableOrName);
    const suffix = isEnum ? 'enum_check' : 'check';
    return boundedIdentifier(`${table}_${shortHash(expression)}_${suffix}`);
  }

  exclusionConstraintName(
    tableOrName: Table | string,
    expression: string,
  ): string {
    const table = this.getTableName(tableOrName);
    return boundedIdentifier(`${table}_${shortHash(expression)}_excl`);
  }

  /** A partial variant (`where`) gets a hash of its predicate to stay unique. */
  private compose(
    tableOrName: Table | string,
    columnNames: readonly string[],
    suffix: string,
    where?: string,
  ): string {
    const parts = [this.getTableName(tableOrName), ...columnNames];
    if (where) {
      parts.push(shortHash(where));
    }
    parts.push(suffix);
    return boundedIdentifier(parts.join('_'));
  }
}
