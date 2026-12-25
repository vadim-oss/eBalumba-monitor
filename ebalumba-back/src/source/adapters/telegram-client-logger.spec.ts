import { LogLevel } from 'teleproto/extensions/Logger';
import { teleprotoLogger } from './telegram-client-logger';

describe('teleprotoLogger', () => {
  function routed() {
    const logger = {
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
      verbose: jest.fn(),
    };
    return { logger, teleproto: teleprotoLogger(logger) };
  }

  it('routes records to the application logger instead of stdout', () => {
    const { logger, teleproto } = routed();
    const stdout = jest.spyOn(console, 'log').mockImplementation(() => {});

    teleproto.error('Connection closed', new Error('socket hang up'));
    teleproto.warn('Retrying');
    teleproto.info('Connecting to 149.154.167.51:443/TCPFull...');
    teleproto.debug('Sending ping');

    expect(stdout).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('"message":"Connection closed"'),
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('socket hang up'),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('"event":"telegram_client_log"'),
    );
    expect(logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('Connecting to'),
    );
    expect(logger.verbose).toHaveBeenCalledWith(
      expect.stringContaining('Sending ping'),
    );
    stdout.mockRestore();
  });

  it('lets every level through so the application logger decides', () => {
    expect(routed().teleproto.canSend(LogLevel.DEBUG)).toBe(true);
  });
});
