export function evidenceObservedAt(
  signal: {
    rawMessage?: { publishedAt?: Date | string | number | null } | null;
  },
  now = new Date(),
): Date {
  const publishedAt = toEvidenceDate(signal.rawMessage?.publishedAt);
  return publishedAt ?? now;
}

export function isEvidenceTtlExpired(
  evidenceAt: Date,
  ttlMinutes: number,
  now = new Date(),
): boolean {
  return now.getTime() >= evidenceAt.getTime() + ttlMinutes * 60_000;
}

/** The later of two timestamps. */
export function laterOf(current: Date, incoming: Date): Date {
  return current.getTime() >= incoming.getTime() ? current : incoming;
}

function toEvidenceDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return null;
}
