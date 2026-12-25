/**
 * One source message counts once in retrieval: the search query
 * (`retainedRow` in rag-experience.search-query.ts) keeps a retrievable row
 * only when `NOT EXISTS` a retrievable row of the same message identity that
 * is newer. These helpers apply the same rule in memory:
 *
 * - identity: `orig:<original source id>\u001f<original external id>` when
 *   both original ids are present (an empty string is present, as with SQL
 *   `IS NOT NULL`), else `raw:<raw message id>`;
 * - retained row: `dataset_created_at DESC NULLS LAST`, then
 *   `updated_at DESC`, then `id DESC` (canonical lowercase uuids compare as
 *   their text).
 *
 * A timestamp given as Postgres text keeps its microseconds, so the order is
 * the one the database computes; a `Date` carries milliseconds only.
 */

export interface MessageIdentityRow {
  id: string;
  rawMessageId: string;
  originalSourceId?: string | null;
  originalExternalMessageId?: string | null;
  datasetCreatedAt?: Date | string | null;
  updatedAt?: Date | string | null;
}

export function originalMessageKey(input: {
  originalSourceId?: string | null;
  originalExternalMessageId?: string | null;
  rawMessageId: string;
}): string {
  if (
    input.originalSourceId != null &&
    input.originalExternalMessageId != null
  ) {
    return `orig:${input.originalSourceId}\u001f${input.originalExternalMessageId}`;
  }
  return `raw:${input.rawMessageId}`;
}

/** The rows retrieval would keep: one per message identity, input order of the winners. */
export function collapseByOriginalMessage<T extends MessageIdentityRow>(
  rows: T[],
): T[] {
  const winners = new Map<string, T>();
  for (const row of rows) {
    const key = originalMessageKey(row);
    const current = winners.get(key);
    if (!current || compareRevisionWinners(row, current) > 0) {
      winners.set(key, row);
    }
  }
  return [...winners.values()];
}

/** Positive when `left` is newer than `right`, so `left` is retained. */
function compareRevisionWinners(
  left: MessageIdentityRow,
  right: MessageIdentityRow,
): number {
  return (
    compareValues(
      timeMicros(left.datasetCreatedAt),
      timeMicros(right.datasetCreatedAt),
    ) ||
    compareValues(timeMicros(left.updatedAt), timeMicros(right.updatedAt)) ||
    compareValues(left.id, right.id)
  );
}

/** -1, 0 or 1; safe for two equal infinities, unlike a subtraction. */
function compareValues<T extends number | string>(left: T, right: T): number {
  if (left === right) {
    return 0;
  }
  return left > right ? 1 : -1;
}

const PG_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:(Z)|([+-])(\d{2})(?::?(\d{2}))?)?$/;

/**
 * Microseconds since the epoch; null and unparseable values sort last
 * (`NULLS LAST` under DESC). Text without an offset is read as UTC, which
 * keeps every `timestamp without time zone` column comparable with itself.
 */
function timeMicros(value: Date | string | null | undefined): number {
  if (value == null) {
    return Number.NEGATIVE_INFINITY;
  }
  if (value instanceof Date) {
    return finiteMicros(value.getTime() * 1000);
  }
  const match = PG_TIMESTAMP.exec(value.trim());
  if (!match) {
    return finiteMicros(Date.parse(value) * 1000);
  }
  const [, year, month, day, hour, minute, second, fraction, zulu, sign] =
    match;
  const base = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  const micros = Number((fraction ?? '').padEnd(6, '0').slice(0, 6));
  const offsetMinutes =
    zulu || !sign
      ? 0
      : (sign === '-' ? -1 : 1) *
        (Number(match[10]) * 60 + Number(match[11] ?? '0'));
  return (base - offsetMinutes * 60_000) * 1000 + micros;
}

function finiteMicros(value: number): number {
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
}
