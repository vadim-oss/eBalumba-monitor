import { EntityManager } from 'typeorm';

type Queryable = {
  query: (sql: string, parameters?: unknown[]) => Promise<unknown>;
};

export function understandingRunLockKey(rawMessageId: string): string {
  return `message-understanding-run|${rawMessageId}`;
}

export function rawMessageProcessingLockKey(rawMessageId: string): string {
  return `raw-message-process|${rawMessageId}`;
}

export async function acquireAdvisoryXactLock(
  manager: EntityManager,
  key: string,
): Promise<void> {
  await manager.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
    [key],
  );
}

export async function acquireAdvisorySessionLock(
  client: Queryable,
  key: string,
): Promise<void> {
  await client.query('SELECT pg_advisory_lock(hashtextextended($1::text, 0))', [
    key,
  ]);
}

export async function releaseAdvisorySessionLock(
  client: Queryable,
  key: string,
): Promise<void> {
  await client.query(
    'SELECT pg_advisory_unlock(hashtextextended($1::text, 0))',
    [key],
  );
}
