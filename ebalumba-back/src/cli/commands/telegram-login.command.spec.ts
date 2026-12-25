import { CliUsageError, type CliIo } from '../cli-command';
import {
  MISSING_TELEGRAM_CREDENTIALS,
  TelegramLoginCommand,
  type TelegramCredentials,
  type TelegramLoginDeps,
} from './telegram-login.command';

function io(): CliIo & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    cwd: '/work',
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  };
}

function deps(apiId: string, apiHash: string): jest.Mocked<TelegramLoginDeps> {
  return {
    rawCredentials: jest.fn(() => ({ apiId, apiHash })),
    login: jest.fn(
      async (_credentials: TelegramCredentials, _io: CliIo) => 'session-string',
    ),
  };
}

describe('TelegramLoginCommand', () => {
  it('logs in with the configured credentials and prints the session', async () => {
    const d = deps(' 12345 ', ' hash ');
    const output = io();

    await expect(new TelegramLoginCommand(d).run([], output)).resolves.toBe(0);

    expect(d.login).toHaveBeenCalledWith(
      { apiId: 12345, apiHash: 'hash' },
      output,
    );
    expect(output.out).toEqual(['TELEGRAM_SESSION=session-string']);
  });

  it.each([
    ['', ''],
    ['12345', ''],
    ['', 'hash'],
    ['0', 'hash'],
    ['12a', 'hash'],
  ])(
    'reports missing credentials (%j, %j) and exits 1 without logging in',
    async (apiId, apiHash) => {
      const d = deps(apiId, apiHash);
      const output = io();

      await expect(new TelegramLoginCommand(d).run([], output)).resolves.toBe(
        1,
      );
      expect(output.err).toEqual([MISSING_TELEGRAM_CREDENTIALS]);
      expect(d.login).not.toHaveBeenCalled();
    },
  );

  it('takes no arguments', async () => {
    const d = deps('12345', 'hash');

    await expect(
      new TelegramLoginCommand(d).run(['--phone', '1'], io()),
    ).rejects.toBeInstanceOf(CliUsageError);
    expect(d.rawCredentials).not.toHaveBeenCalled();
  });
});
