import { AiProviderTimeoutError } from '../providers/ai-provider.errors';

export type LlmErrorClass = 'timeout' | 'rate_limit' | 'provider' | 'unknown';

/**
 * Coarse class of a provider failure for the call log. Our own timeout error
 * and an HTTP status in the error's `status` / `statusCode` field decide
 * first; third-party SDK errors carry no common type, so their message is
 * then matched on whole words only (a number inside another token, as in
 * "max 1500 tokens", is not a status code).
 */
export function classifyLlmError(error: unknown): LlmErrorClass {
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  const code = stringField(error, 'code');
  if (error instanceof AiProviderTimeoutError || name === 'AbortError') {
    return 'timeout';
  }
  const byStatus = classifyStatus(httpStatusOf(error));
  if (byStatus) {
    return byStatus;
  }
  const combined = `${name} ${message} ${code}`;
  const match = ERROR_MARKERS.find(([, markers]) =>
    markers.some((marker) => marker.test(combined)),
  );
  return match ? match[0] : 'unknown';
}

const ERROR_MARKERS: ReadonlyArray<
  readonly [LlmErrorClass, readonly RegExp[]]
> = [
  ['timeout', [/\btimed out\b/i, /\btimeout\b/i]],
  ['rate_limit', [/\b429\b/, /\brate limit\b/i, /\bresource_exhausted\b/i]],
  [
    'provider',
    [/\beconnreset\b/i, /\beconnrefused\b/i, /\bsocket\b/i, /\b50[0234]\b/],
  ],
];

/** Server-side HTTP failures of the provider or its gateway. */
const PROVIDER_STATUSES: ReadonlySet<number> = new Set([500, 502, 503, 504]);

function classifyStatus(status: number | null): LlmErrorClass | null {
  if (status === 429) {
    return 'rate_limit';
  }
  if (PROVIDER_STATUSES.has(status ?? 0)) {
    return 'provider';
  }
  return null;
}

function httpStatusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  for (const key of ['status', 'statusCode'] as const) {
    const value = (error as Record<string, unknown>)[key];
    if (typeof value === 'number' && Number.isInteger(value)) {
      return value;
    }
  }
  return null;
}

function stringField(error: unknown, key: string): string {
  if (typeof error !== 'object' || error === null || !(key in error)) {
    return '';
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}
