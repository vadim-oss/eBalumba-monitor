import { JsonLogger, messageObjectFields } from './json-logger.service';

describe('JsonLogger', () => {
  function written(run: (logger: JsonLogger) => void): Record<string, unknown> {
    const stdout = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    const stderr = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    try {
      run(new JsonLogger());
      const [line] = [...stdout.mock.calls, ...stderr.mock.calls][0];
      return JSON.parse(String(line)) as Record<string, unknown>;
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  }

  it('merges a JSON object message into the line instead of encoding it twice', () => {
    const line = written((logger) =>
      logger.log(
        JSON.stringify({ event: 'source_message_received', count: 2 }),
        'IngestionService',
      ),
    );

    expect(line).toMatchObject({
      level: 'info',
      context: 'IngestionService',
      event: 'source_message_received',
      count: 2,
    });
    expect(line).not.toHaveProperty('message');
  });

  it('merges an object message and keeps the line fields', () => {
    const line = written((logger) =>
      logger.error({ event: 'boom', level: 'spoofed' }, 'stack', 'Filter'),
    );

    expect(line).toMatchObject({
      level: 'error',
      event: 'boom',
      trace: 'stack',
      context: 'Filter',
    });
  });

  it('keeps plain text and JSON arrays as the message', () => {
    expect(written((logger) => logger.warn('plain words'))).toMatchObject({
      message: 'plain words',
    });
    expect(written((logger) => logger.debug('[1,2]'))).toMatchObject({
      message: '[1,2]',
    });
  });
});

describe('messageObjectFields', () => {
  it('parses only the JSON text of an object', () => {
    expect(messageObjectFields('{"event":"x"}')).toEqual({ event: 'x' });
    expect(messageObjectFields('{not json')).toBeNull();
    expect(messageObjectFields('text')).toBeNull();
    expect(messageObjectFields({ event: 'x' })).toBeNull();
  });
});
