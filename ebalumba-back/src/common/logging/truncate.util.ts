export function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength)}...`;
}

export interface TruncatedLogField {
  value: string;
  truncated: boolean;
}

export function truncateForLog(
  value: unknown,
  maxLength: number,
): TruncatedLogField {
  const text = typeof value === 'string' ? value : serializeUnknown(value);
  if (text.length <= maxLength) {
    return { value: text, truncated: false };
  }
  return { value: `${text.slice(0, maxLength)}...`, truncated: true };
}

function serializeUnknown(value: unknown): string {
  if (value === undefined || value === null) {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return unserializableToString(value);
  }
}

export function serializeForLog(
  value: unknown,
  maxLength: number,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value === 'string') {
    return truncateText(value, maxLength);
  }

  try {
    return truncateText(JSON.stringify(value), maxLength);
  } catch {
    return truncateText(unserializableToString(value), maxLength);
  }
}

/** Text for a value JSON.stringify rejects (a BigInt or a circular object). */
function unserializableToString(value: unknown): string {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  return Object.prototype.toString.call(value);
}
