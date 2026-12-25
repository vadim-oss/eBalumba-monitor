import type { AuditSqlClient } from './corpus-revalidation.reader';

/**
 * Which database an audit talks to, as the server itself
 * reports it. Never contains the user name or password.
 */
export interface DbIdentity {
  database: string;
  /** pg_database.oid: changes when the database is dropped and recreated. */
  databaseOid: string;
  schema: string;
  /** Exact server version: a patch upgrade requires a new audit. */
  serverVersionNum: string;
  /** pg_control_system().system_identifier, or null without the privilege. */
  systemIdentifier: string | null;
  host: string;
  port: number;
  /** 'server' from inet_server_addr()/port(), 'config' over a Unix socket. */
  hostSource: 'server' | 'config';
}

export async function readDbIdentity(
  client: AuditSqlClient,
  options: { schema?: string; configHost: string; configPort: number },
): Promise<DbIdentity> {
  const { rows } = await client.query<{
    database: string;
    database_oid: string;
    schema: string | null;
    server_version_num: string;
    server_addr: string | null;
    server_port: number | null;
    can_read_control: boolean;
  }>(
    `SELECT current_database() AS database,
            (SELECT oid FROM pg_database WHERE datname = current_database())::text AS database_oid,
            current_schema() AS schema,
            current_setting('server_version_num') AS server_version_num,
            host(inet_server_addr()) AS server_addr,
            inet_server_port() AS server_port,
            has_function_privilege('pg_control_system()', 'EXECUTE') AS can_read_control`,
  );
  const row = rows[0];
  if (!row) {
    throw new Error('Could not read the database identity');
  }
  let systemIdentifier: string | null = null;
  if (row.can_read_control) {
    const control = await client.query<{ system_identifier: string }>(
      'SELECT system_identifier::text AS system_identifier FROM pg_control_system()',
    );
    systemIdentifier = control.rows[0]?.system_identifier ?? null;
  }
  const fromServer = row.server_addr != null && row.server_port != null;
  return {
    database: row.database,
    databaseOid: row.database_oid,
    schema: options.schema ?? row.schema ?? '',
    serverVersionNum: row.server_version_num,
    systemIdentifier,
    host: fromServer ? String(row.server_addr) : options.configHost,
    port: fromServer ? Number(row.server_port) : options.configPort,
    hostSource: fromServer ? 'server' : 'config',
  };
}

export function isCompleteDbIdentity(value: unknown): value is DbIdentity {
  const identity = value as Partial<DbIdentity> | null;
  return Boolean(
    identity &&
    typeof identity.database === 'string' &&
    identity.database.length > 0 &&
    typeof identity.databaseOid === 'string' &&
    identity.databaseOid.length > 0 &&
    typeof identity.schema === 'string' &&
    identity.schema.length > 0 &&
    typeof identity.serverVersionNum === 'string' &&
    typeof identity.host === 'string' &&
    identity.host.length > 0 &&
    typeof identity.port === 'number',
  );
}
