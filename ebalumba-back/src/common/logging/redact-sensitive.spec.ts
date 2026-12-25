import {
  looksLikeSecret,
  REDACTED,
  redactSecretsInText,
  redactSensitive,
} from './redact-sensitive';

describe('redactSensitive', () => {
  it('replaces credential fields at any depth and keeps token counters', () => {
    expect(
      redactSensitive({
        apiKey: 'AIzaabcdefghijklmnopqrstuvwxyz012345',
        thoughtSignature: 'keep-out',
        password: 'p',
        clientSecret: 's',
        session: '1BQANOTAREALSESSION',
        items: [{ accessToken: 't', token: 't', name: 'n' }],
        nested: { authorization: 'Bearer abc' },
        usage_metadata: { input_tokens: 10, output_tokens: 4 },
        maxOutputTokens: 1024,
      }),
    ).toEqual({
      apiKey: REDACTED,
      thoughtSignature: REDACTED,
      password: REDACTED,
      clientSecret: REDACTED,
      session: REDACTED,
      items: [{ accessToken: REDACTED, token: REDACTED, name: 'n' }],
      nested: { authorization: REDACTED },
      usage_metadata: { input_tokens: 10, output_tokens: 4 },
      maxOutputTokens: 1024,
    });
  });

  it('masks keys and bearer tokens inside free text', () => {
    const googleKey = 'AIzaabcdefghijklmnopqrstuvwxyz012345';
    const openAiKey = 'sk-proj_abcdefghijklmnop1234';
    expect(
      redactSensitive({
        error: `401 for key=${googleKey} (fallback ${openAiKey})`,
        header: 'Authorization: Bearer eyJhbGciOi.payload.sig rest',
        note: 'skies clear over Port Aldin',
      }),
    ).toEqual({
      error: '401 for key=[redacted] (fallback [redacted])',
      header: 'Authorization: Bearer [redacted] rest',
      note: 'skies clear over Port Aldin',
    });
    expect(redactSecretsInText(`key ${googleKey}`)).toBe('key [redacted]');
  });

  it('flags text that contains a key anywhere', () => {
    expect(
      looksLikeSecret('term AIzaabcdefghijklmnopqrstuvwxyz012345 here'),
    ).toBe(true);
    expect(looksLikeSecret('Thunderhead')).toBe(false);
  });

  it('keeps scalars and replaces a cycle and deep nesting', () => {
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    let deep: Record<string, unknown> = { leaf: true };
    for (let level = 0; level < 12; level += 1) {
      deep = { deep };
    }

    expect(redactSensitive('text')).toBe('text');
    expect(redactSensitive(42)).toBe(42);
    expect(redactSensitive(circular)).toEqual({
      name: 'loop',
      self: '[circular]',
    });
    expect(JSON.stringify(redactSensitive(deep))).toContain('[truncated]');
  });
});
