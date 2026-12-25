import { TypeOrmAppLogger } from './typeorm-app.logger';

describe('TypeOrmAppLogger', () => {
  it('logs failed queries as postgres_query_failed with SQL', () => {
    const error = jest.fn();
    const logger = new TypeOrmAppLogger({
      error,
      warn: jest.fn(),
      log: jest.fn(),
    } as never);

    logger.logQueryError('read ECONNRESET', 'SELECT * FROM threat_events', [
      'active',
    ]);

    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('"event":"postgres_query_failed"'),
    );
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('SELECT * FROM threat_events'),
    );
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('read ECONNRESET'),
    );
  });

  it('logs the number of parameters, never their values', () => {
    const error = jest.fn();
    const warn = jest.fn();
    const logger = new TypeOrmAppLogger({
      error,
      warn,
      log: jest.fn(),
    } as never);

    logger.logQueryError('boom', 'UPDATE raw_messages SET text = $1', [
      'Bayside. Storm cell circling over the bay',
    ]);
    logger.logQuerySlow(2500, 'SELECT * FROM installations WHERE id = $1', [
      '8a3c5e71-1d9b-4c2f-a6e8-3b7d0f4c2e95',
    ]);

    const [[failed]] = error.mock.calls as string[][];
    const [[slow]] = warn.mock.calls as string[][];
    expect(failed).toContain('"parameterCount":1');
    expect(failed).not.toContain('Storm cell');
    expect(slow).toContain('"event":"postgres_query_slow"');
    expect(slow).toContain('"durationMs":2500');
    expect(slow).not.toContain('8a3c5e71');
  });
});

describe('TypeOrmAppLogger log kinds', () => {
  function sinks() {
    return { error: jest.fn(), warn: jest.fn(), log: jest.fn() };
  }

  it('drops schema-build output and keeps migrations by default', () => {
    const sink = sinks();
    const logger = new TypeOrmAppLogger(sink as never);

    logger.logSchemaBuild('creating a new table: public.regions');
    logger.logMigration('Migration InitialSchema has been executed');

    expect(sink.log).toHaveBeenCalledTimes(1);
    expect(sink.log).toHaveBeenCalledWith(
      'Migration InitialSchema has been executed',
    );
  });

  it('honours an explicit list of kinds', () => {
    const sink = sinks();
    const logger = new TypeOrmAppLogger(sink as never, ['schema']);

    logger.logSchemaBuild('creating a new table: public.regions');
    logger.logQueryError('boom', 'SELECT 1');
    logger.log('warn', 'pool exhausted');

    expect(sink.log).toHaveBeenCalledWith(
      'creating a new table: public.regions',
    );
    expect(sink.error).not.toHaveBeenCalled();
    expect(sink.warn).not.toHaveBeenCalled();
  });
});
