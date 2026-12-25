/**
 * Text form of a loosely typed dataset or payload value (JSONL rows, jsonb
 * payloads). `null` and `undefined` give the fallback; strings pass through;
 * numbers, booleans and dates use their standard string form; any other
 * object is serialized as JSON.
 */
export function datasetText(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) {
    return fallback;
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toString();
  }
  return JSON.stringify(value);
}

/** The value when it is a string, else null. */
export function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
