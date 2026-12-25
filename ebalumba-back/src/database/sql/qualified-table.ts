import type { DataSource } from 'typeorm';

/**
 * Table name for raw SQL, prefixed with the data source schema when one is
 * configured (the pg integration specs run in their own schemas).
 */
export function qualifiedTable(dataSource: DataSource, table: string): string {
  const schema =
    'schema' in dataSource.options ? dataSource.options.schema : undefined;
  return schema ? `"${schema}".${table}` : table;
}
