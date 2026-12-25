import { classifyLlmError } from './classify-llm-error';

describe('classifyLlmError', () => {
  it('classifies timeouts', () => {
    expect(
      classifyLlmError(new Error('Gemini request timed out after 3000ms')),
    ).toBe('timeout');
  });

  it('classifies rate limits', () => {
    expect(classifyLlmError(new Error('429 RESOURCE_EXHAUSTED'))).toBe(
      'rate_limit',
    );
  });

  it('classifies provider transport errors', () => {
    expect(classifyLlmError(new Error('read ECONNRESET'))).toBe('provider');
    expect(classifyLlmError(new Error('503 Service Unavailable'))).toBe(
      'provider',
    );
    expect(classifyLlmError(new Error('502 Bad Gateway'))).toBe('provider');
    expect(classifyLlmError(new Error('upstream answered 504'))).toBe(
      'provider',
    );
  });

  it('reads the HTTP status from the error before the message', () => {
    expect(
      classifyLlmError(
        Object.assign(new Error('Too Many Requests'), { status: 429 }),
      ),
    ).toBe('rate_limit');
    expect(
      classifyLlmError(
        Object.assign(new Error('Internal Server Error'), { statusCode: 500 }),
      ),
    ).toBe('provider');
    for (const status of [502, 504]) {
      expect(
        classifyLlmError(Object.assign(new Error('upstream'), { status })),
      ).toBe('provider');
    }
  });

  it('does not read a status code out of another number or word', () => {
    expect(
      classifyLlmError(new Error('prompt too long: max 1500 tokens')),
    ).toBe('unknown');
    expect(classifyLlmError(new Error('answer id 4290 rejected'))).toBe(
      'unknown',
    );
    expect(classifyLlmError(new Error('websockets are not supported'))).toBe(
      'unknown',
    );
  });
});
