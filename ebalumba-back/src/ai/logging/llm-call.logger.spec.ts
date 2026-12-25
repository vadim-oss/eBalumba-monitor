import { Logger } from '@nestjs/common';
import { LlmCallLogger } from './llm-call.logger';
import { AppConfig } from '../../common/config/app-config.service';
import {
  looksLikeSecret,
  redactSensitive,
} from '../../common/logging/redact-sensitive';

type LogMock = jest.SpiedFunction<Logger['log']>;

interface LoggedPayload {
  event: string;
  durationMs?: number;
  cacheStatus?: string;
  humanMessage?: { value: string };
}

function loggedPayload(log: LogMock, call: number): LoggedPayload {
  return JSON.parse(String(log.mock.calls[call][0])) as LoggedPayload;
}

function createLogger(enabled: boolean): {
  logger: LlmCallLogger;
  log: LogMock;
} {
  const log = jest
    .spyOn(Logger.prototype, 'log')
    .mockImplementation(() => undefined);
  const logger = new LlmCallLogger({
    ai: { llmResponsesLoggingEnabled: () => enabled },
  } as unknown as AppConfig);
  return { logger, log };
}

const baseInput = {
  llmCallId: 'call-1',
  provider: 'gemini',
  model: 'gemini-3.1-flash-lite',
  promptId: 'ambiguity-resolution',
  promptVersion: 2,
  messages: [
    { role: 'system' as const, content: 'system rules' },
    { role: 'human' as const, content: '{"text":"Riverton"}' },
  ],
  responseSchema: { type: 'object' },
  generationParameters: { thinkingSummaries: 'auto', apiKey: 'AIzaSECRET' },
  timeoutMs: 3000,
  durationMs: 42,
  cacheKey: 'abc',
  cacheHit: false,
  cacheStatus: 'disabled' as const,
  success: true,
  parsed: { decision: 'selected', evidence: 'state' },
  evidence: 'state',
  thinkingSummary: null,
  rawMessage: { thoughtSignature: 'sig-secret', content: 'ok' },
  finishReason: 'STOP',
  usage: {
    inputTokens: 1,
    outputTokens: 2,
    totalTokens: 3,
    reasoningTokens: null,
  },
};

describe('LlmCallLogger', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not write prompt or response bodies when detailed logging is off', () => {
    const { logger, log } = createLogger(false);
    logger.log(baseInput);
    expect(log).toHaveBeenCalledTimes(1);
    const payload = loggedPayload(log, 0);
    expect(payload.event).toBe('llm_call_summary');
    expect(payload.durationMs).toBe(42);
    expect(payload.cacheStatus).toBe('disabled');
    expect(payload).not.toHaveProperty('humanMessage');
    expect(payload).not.toHaveProperty('parsedStructuredResponse');
  });

  it('writes request, response and duration when detailed logging is on', () => {
    const { logger, log } = createLogger(true);
    logger.log(baseInput);
    expect(log).toHaveBeenCalledTimes(2);
    const detailed = loggedPayload(log, 1);
    expect(detailed.event).toBe('llm_request_response');
    expect(detailed.humanMessage?.value).toContain('Riverton');
    expect(detailed.durationMs).toBe(42);
    expect(detailed.cacheStatus).toBe('disabled');
    expect(JSON.stringify(detailed)).not.toContain('AIzaSECRET');
    expect(JSON.stringify(detailed)).not.toContain('sig-secret');
  });
});

describe('redactSensitive', () => {
  it('strips API keys and thoughtSignature', () => {
    expect(
      redactSensitive({
        apiKey: 'AIzaabcdefghijklmnopqrstuvwxyz012345',
        thoughtSignature: 'keep-out',
        nested: { authorization: 'Bearer abc' },
        usage_metadata: { input_tokens: 10, output_tokens: 4 },
      }),
    ).toEqual({
      apiKey: '[redacted]',
      thoughtSignature: '[redacted]',
      nested: { authorization: '[redacted]' },
      usage_metadata: { input_tokens: 10, output_tokens: 4 },
    });
  });

  it('redacts keys and tokens inside longer text', () => {
    const googleKey = 'AIzaabcdefghijklmnopqrstuvwxyz012345';
    const openAiKey = 'sk-proj_abcdefghijklmnop1234';
    const redacted = redactSensitive({
      error: `401 for key=${googleKey} (fallback ${openAiKey})`,
      header: 'Authorization: Bearer eyJhbGciOi.payload.sig rest',
      note: 'skies clear over Port Aldin',
    });
    expect(redacted).toEqual({
      error: '401 for key=[redacted] (fallback [redacted])',
      header: 'Authorization: Bearer [redacted] rest',
      note: 'skies clear over Port Aldin',
    });
  });

  it('flags text that contains a key anywhere', () => {
    expect(
      looksLikeSecret('term AIzaabcdefghijklmnopqrstuvwxyz012345 here'),
    ).toBe(true);
    expect(looksLikeSecret('Thunderhead')).toBe(false);
  });
});
