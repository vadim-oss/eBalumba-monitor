/**
 * Raw SQL with named parameters (`:embedding`, `:topK`) compiled to the
 * positional `$n` form the pg driver expects, so a long query reads by name
 * instead of by position. Casts (`:embedding::vector`), quoted literals
 * (`'o:'`) and quoted identifiers are left alone.
 *
 * `SqlQueryBuilder` composes named CTEs over one parameter set: a query that
 * needs a second ranking branch adds one more `with(...)` and a different
 * final select, and every branch shares the same bound values.
 */

export type SqlParams = Readonly<Record<string, unknown>>;

export interface CompiledSql {
  text: string;
  values: unknown[];
}

export class NamedSqlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NamedSqlError';
  }
}

const IDENTIFIER_START = /[A-Za-z_]/;
const IDENTIFIER_PART = /[A-Za-z0-9_]/;

/**
 * Replaces each `:name` with `$n`. A name used twice binds one value; values
 * are ordered by first use. A placeholder without a value, or a value no
 * placeholder uses, throws: both are typos that would otherwise fail late.
 */
export function compileNamedSql(sql: string, params: SqlParams): CompiledSql {
  const positions = new Map<string, number>();
  const values: unknown[] = [];
  let text = '';
  let index = 0;
  while (index < sql.length) {
    const char = sql[index];
    if (char === "'" || char === '"') {
      const end = closingQuote(sql, index);
      text += sql.slice(index, end);
      index = end;
      continue;
    }
    if (char === ':' && sql[index + 1] === ':') {
      text += '::';
      index += 2;
      continue;
    }
    if (char === ':' && IDENTIFIER_START.test(sql[index + 1] ?? '')) {
      let end = index + 1;
      while (end < sql.length && IDENTIFIER_PART.test(sql[end])) {
        end += 1;
      }
      const name = sql.slice(index + 1, end);
      text += `$${positionOf(name, params, positions, values)}`;
      index = end;
      continue;
    }
    text += char;
    index += 1;
  }
  const unused = Object.keys(params).filter((name) => !positions.has(name));
  if (unused.length > 0) {
    throw new NamedSqlError(`Unused SQL parameters: ${unused.join(', ')}`);
  }
  return { text, values };
}

function positionOf(
  name: string,
  params: SqlParams,
  positions: Map<string, number>,
  values: unknown[],
): number {
  const known = positions.get(name);
  if (known !== undefined) {
    return known;
  }
  if (!Object.prototype.hasOwnProperty.call(params, name)) {
    throw new NamedSqlError(`Missing SQL parameter :${name}`);
  }
  values.push(params[name]);
  positions.set(name, values.length);
  return values.length;
}

/** Index just past the quote closing the one at `open` (doubled quotes escape). */
function closingQuote(sql: string, open: number): number {
  const quote = sql[open];
  let index = open + 1;
  while (index < sql.length) {
    if (sql[index] === quote) {
      if (sql[index + 1] === quote) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    index += 1;
  }
  throw new NamedSqlError(`Unterminated ${quote} quote in SQL`);
}

export interface CteOptions {
  /**
   * `AS MATERIALIZED`: the CTE is planned and evaluated on its own instead of
   * being inlined into the query that reads it, e.g. so that an indexed
   * predicate is answered from its index rather than re-checked per joined
   * row.
   */
  materialized?: boolean;
}

export class SqlQueryBuilder {
  private readonly ctes: Array<{
    name: string;
    sql: string;
    materialized: boolean;
  }> = [];

  /** Adds a CTE; later CTEs and the final select may reference earlier ones. */
  with(name: string, sql: string, options: CteOptions = {}): this {
    if (this.ctes.some((cte) => cte.name === name)) {
      throw new NamedSqlError(`Duplicate CTE ${name}`);
    }
    this.ctes.push({
      name,
      sql: sql.trim(),
      materialized: options.materialized === true,
    });
    return this;
  }

  build(select: string, params: SqlParams): CompiledSql {
    const ctes = this.ctes.map(
      ({ name, sql, materialized }) =>
        `${name} AS ${materialized ? 'MATERIALIZED ' : ''}(\n${sql}\n)`,
    );
    const sql =
      ctes.length > 0
        ? `WITH ${ctes.join(',\n')}\n${select.trim()}`
        : select.trim();
    return compileNamedSql(sql, params);
  }
}
