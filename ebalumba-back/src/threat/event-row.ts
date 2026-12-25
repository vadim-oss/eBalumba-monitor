import type { LoggerService } from '@nestjs/common';
import {
  isInfoEventStatus,
  isInfoHorizon,
  isMovementDirection,
  isThreatEndReason,
  isThreatStatus,
  isThreatType,
  ThreatScope,
} from '../common/enums';
import { serializeError } from '../common/logging/error-serialize';
import { InfoEvent } from './entities/info-event.entity';
import { ThreatEvent } from './entities/threat-event.entity';

/**
 * Strict parsers for `RETURNING` rows of `threat_events` and `info_events`
 * written with raw SQL. A row with a missing or malformed column throws an
 * `EventRowError` naming the column; nothing is coerced to a default.
 */

/** `RETURNING` column list of `threat_events` (alias `event`) in entity names. */
export const THREAT_EVENT_RETURNING_COLUMNS = `
  event.id,
  event.threat_type AS "threatType",
  event.status,
  event.scope_type AS "scopeType",
  event.country_id AS "countryId",
  event.state_id AS "stateId",
  event.community_id AS "communityId",
  event.district_id AS "districtId",
  event.confidence,
  event.started_at AS "startedAt",
  event.last_evidence_at AS "lastEvidenceAt",
  event.updated_at AS "updatedAt",
  event.ended_at AS "endedAt",
  event.version,
  event.ttl_minutes AS "ttlMinutes",
  event.movement_direction AS "movementDirection",
  event.end_reason AS "endReason",
  event.created_at AS "createdAt"`;

/** `RETURNING` column list of `info_events` (alias `event`) in entity names. */
export const INFO_EVENT_RETURNING_COLUMNS = `
  event.id,
  event.status,
  event.scope_type AS "scopeType",
  event.country_id AS "countryId",
  event.state_id AS "stateId",
  event.horizon,
  event.summary AS "summary",
  event.last_evidence_at AS "lastEvidenceAt",
  event.expires_at AS "expiresAt",
  event.version,
  event.created_at AS "createdAt",
  event.updated_at AS "updatedAt"`;

export type EventRowKind = 'threat_event' | 'info_event';

export class EventRowError extends Error {
  constructor(
    readonly kind: EventRowKind,
    readonly reason: string,
  ) {
    super(`invalid_${kind}_row:${reason}`);
    this.name = 'EventRowError';
  }
}

/**
 * TypeORM's PostgreSQL `Repository.query()` returns `[rows, affectedCount]`
 * for UPDATE. Other drivers and tests may return a plain `rows[]`.
 */
export function queryReturningRows(result: unknown): unknown[] {
  if (!Array.isArray(result)) {
    return [];
  }
  if (
    result.length === 2 &&
    Array.isArray(result[0]) &&
    typeof result[1] === 'number'
  ) {
    return result[0];
  }
  return result;
}

/** First row of a query-builder `RETURNING` result, or null. */
export function firstReturningRow(raw: unknown): unknown {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  return raw[0];
}

/**
 * Parses every row of a raw `RETURNING` result; a row that does not parse is
 * logged as `<kind>_row_invalid` and skipped.
 */
export function parseReturningRows<T>(
  result: unknown,
  parse: (row: unknown) => T,
  logger: Pick<LoggerService, 'error'>,
): T[] {
  const parsed: T[] = [];
  for (const row of queryReturningRows(result)) {
    try {
      parsed.push(parse(row));
    } catch (error) {
      const known = error instanceof EventRowError ? error : null;
      logger.error(
        JSON.stringify({
          event: `${known?.kind ?? 'event'}_row_invalid`,
          reason: known?.reason ?? 'invalid_row',
          error: serializeError(error),
        }),
      );
    }
  }
  return parsed;
}

export function toThreatEvent(row: unknown): ThreatEvent {
  const read = rowReader('threat_event', row);
  const id = read.id();
  const threatType = read.required('threatType', 'threat_type');
  if (!isThreatType(threatType)) {
    throw read.error('missing_threat_type');
  }
  const status = read.required('status');
  if (!isThreatStatus(status)) {
    throw read.error('missing_status');
  }
  const movementDirection = read.optional(
    'movementDirection',
    'movement_direction',
  );
  if (
    movementDirection !== null &&
    !(
      typeof movementDirection === 'string' &&
      isMovementDirection(movementDirection)
    )
  ) {
    throw read.error('invalid_movement_direction');
  }
  const endReason = read.optional('endReason', 'end_reason');
  if (endReason !== null && !isThreatEndReason(endReason)) {
    throw read.error('invalid_end_reason');
  }
  return {
    id,
    threatType,
    status,
    scopeType: read.scope(),
    countryId: read.nullableString('countryId', 'country_id'),
    stateId: read.nullableString('stateId', 'state_id'),
    communityId: read.nullableString('communityId', 'community_id'),
    districtId: read.nullableString('districtId', 'district_id'),
    confidence: read.number('confidence'),
    startedAt: read.date('startedAt', 'started_at'),
    lastEvidenceAt: read.date('lastEvidenceAt', 'last_evidence_at'),
    updatedAt: read.date('updatedAt', 'updated_at'),
    endedAt: read.nullableDate('endedAt', 'ended_at'),
    version: read.version(),
    ttlMinutes: read.number('ttlMinutes', 'ttl_minutes'),
    movementDirection,
    endReason,
    createdAt: read.date('createdAt', 'created_at'),
  };
}

export function toInfoEvent(row: unknown): InfoEvent {
  const read = rowReader('info_event', row);
  const id = read.id();
  const status = read.required('status');
  if (!isInfoEventStatus(status)) {
    throw read.error('missing_status');
  }
  const horizon = read.required('horizon');
  if (!isInfoHorizon(horizon)) {
    throw read.error('missing_horizon');
  }
  return {
    id,
    status,
    scopeType: read.scope(),
    countryId: read.nullableString('countryId', 'country_id'),
    stateId: read.nullableString('stateId', 'state_id'),
    horizon,
    summary: read.nullableString('summary'),
    lastEvidenceAt: read.date('lastEvidenceAt', 'last_evidence_at'),
    expiresAt: read.date('expiresAt', 'expires_at'),
    version: read.version(),
    createdAt: read.date('createdAt', 'created_at'),
    updatedAt: read.date('updatedAt', 'updated_at'),
  };
}

/** Column readers over one row (camel or snake case); each throws on a bad value. */
function rowReader(kind: EventRowKind, row: unknown) {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) {
    throw new EventRowError(kind, 'invalid_row');
  }
  const value = row as Record<string, unknown>;
  const error = (reason: string) => new EventRowError(kind, reason);
  const optional = (camel: string, snake = camel): unknown =>
    value[camel] ?? value[snake] ?? null;
  const required = (camel: string, snake = camel): unknown => {
    const found = optional(camel, snake);
    if (found === null) {
      throw error(`missing_${snake}`);
    }
    return found;
  };
  const toDate = (raw: unknown, snake: string): Date => {
    const date = parseDate(raw);
    if (!date) {
      throw error(`invalid_${snake}`);
    }
    return date;
  };
  return {
    error,
    optional,
    required,
    id(): string {
      const id = optional('id');
      if (typeof id !== 'string' || id.trim() === '') {
        throw error('empty_id');
      }
      return id.trim();
    },
    scope(): ThreatScope {
      const scope = optional('scopeType', 'scope_type');
      if (
        typeof scope !== 'string' ||
        !(Object.values(ThreatScope) as string[]).includes(scope)
      ) {
        throw error('missing_scope_type');
      }
      return scope as ThreatScope;
    },
    version(): number {
      const parsed = parseNumber(optional('version'));
      if (parsed === null || !Number.isInteger(parsed) || parsed <= 0) {
        throw error('invalid_version');
      }
      return parsed;
    },
    number(camel: string, snake = camel): number {
      const parsed = parseNumber(required(camel, snake));
      if (parsed === null) {
        throw error(`invalid_${snake}`);
      }
      return parsed;
    },
    nullableString(camel: string, snake = camel): string | null {
      const raw = optional(camel, snake);
      if (raw !== null && typeof raw !== 'string') {
        throw error(`invalid_${snake}`);
      }
      return raw;
    },
    date(camel: string, snake = camel): Date {
      return toDate(required(camel, snake), snake);
    },
    nullableDate(camel: string, snake = camel): Date | null {
      const raw = optional(camel, snake);
      return raw === null ? null : toDate(raw, snake);
    },
  };
}

/** A finite number, or a numeric string as PostgreSQL returns `numeric`. */
function parseNumber(raw: unknown): number | null {
  const parsed =
    typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

/** A valid Date from a Date, an ISO string or epoch milliseconds. */
function parseDate(raw: unknown): Date | null {
  const date =
    raw instanceof Date
      ? raw
      : typeof raw === 'string' || typeof raw === 'number'
        ? new Date(raw)
        : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}
