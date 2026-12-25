export const REDACTED = '[redacted]';

/**
 * Credential shapes found anywhere inside a string (a key quoted in an error
 * message counts as much as a bare key): Google API keys, OpenAI-style
 * secret keys and bearer tokens.
 */
const SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> =
  [
    { pattern: /AIza[0-9A-Za-z_-]{20,}/g, replacement: REDACTED },
    { pattern: /\bsk-[A-Za-z0-9_-]{16,}/g, replacement: REDACTED },
    { pattern: /\bBearer\s+\S+/gi, replacement: `Bearer ${REDACTED}` },
  ];

/**
 * Field names whose values are credentials: passwords, secrets, API keys,
 * authorization headers, sessions, Gemini thought signatures and tokens
 * (`token`, `accessToken`, `refresh_token`). Counters such as `input_tokens`
 * or `maxOutputTokens` are not credentials and do not match.
 */
const SENSITIVE_KEY =
  /^(.*password|passwd|.*secret|api[_-]?key|authorization|credentials?|session|thought[_-]?signature|((access|refresh|id|auth|bearer)[_-]?)?token)$/i;

const MAX_DEPTH = 8;

/**
 * `value` with every credential removed, for logs and error bodies: values of
 * sensitive fields (see {@link SENSITIVE_KEY}) are replaced at any depth and
 * credential-shaped substrings of strings are masked. A repeated reference
 * (a cycle) becomes `[circular]`, and nesting deeper than eight levels is cut.
 */
export function redactSensitive(value: unknown): unknown {
  return redact(value, 0, new WeakSet());
}

function redact(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return redactSecretsInText(value);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  if (depth > MAX_DEPTH) {
    return '[truncated]';
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redact(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[key] = SENSITIVE_KEY.test(key)
        ? REDACTED
        : redact(nested, depth + 1, seen);
    }
    return out;
  } finally {
    // Only the current path counts as a cycle; a shared sibling is copied.
    seen.delete(value);
  }
}

/** The text with every credential-shaped substring replaced. */
export function redactSecretsInText(value: string): string {
  return SECRET_PATTERNS.reduce(
    (text, { pattern, replacement }) => text.replace(pattern, replacement),
    value,
  );
}

/** The text contains a credential-shaped substring. */
export function looksLikeSecret(value: string): boolean {
  return redactSecretsInText(value) !== value;
}
