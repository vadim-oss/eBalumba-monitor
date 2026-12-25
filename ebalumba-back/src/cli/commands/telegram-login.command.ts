import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';
import { stdin, stderr } from 'node:process';
import { TelegramClient } from 'teleproto';
import {
  LogLevel,
  Logger as TeleprotoLogger,
} from 'teleproto/extensions/Logger';
import { StringSession } from 'teleproto/sessions';
import { parseEnvSubset } from '../../common/config/env.schema';
import { parseCliArgs } from '../cli-args';
import {
  CliExitCode,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from '../cli-command';

export interface TelegramCredentials {
  apiId: number;
  apiHash: string;
}

export interface TelegramLoginDeps {
  /** TELEGRAM_API_ID / TELEGRAM_API_HASH as configured (possibly empty). */
  rawCredentials: () => { apiId: string; apiHash: string };
  /** Interactive login; resolves to the session string. */
  login: (credentials: TelegramCredentials, io: CliIo) => Promise<string>;
}

export const MISSING_TELEGRAM_CREDENTIALS =
  'TELEGRAM_API_ID and TELEGRAM_API_HASH must be set in ebalumba-back/.env before login.';

/**
 * telegram:login: interactive one-time login for the Telegram source adapter.
 * Prints `TELEGRAM_SESSION=<session>` for `.env`. Reads only the Telegram
 * variables and never opens a database, Redis or the application context.
 */
export class TelegramLoginCommand implements CliCommand {
  constructor(private readonly deps: TelegramLoginDeps = teleprotoLogin) {}

  describe(): string {
    return 'Interactive Telegram login; prints TELEGRAM_SESSION for .env.';
  }

  usage(): string {
    return '';
  }

  async run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue> {
    parseCliArgs(args, { options: {} });
    const credentials = parseCredentials(this.deps.rawCredentials());
    if (!credentials) {
      io.stderr(MISSING_TELEGRAM_CREDENTIALS);
      return CliExitCode.FAILURE;
    }
    const session = await this.deps.login(credentials, io);
    io.stdout(`TELEGRAM_SESSION=${session}`);
    return CliExitCode.SUCCESS;
  }
}

function parseCredentials(raw: {
  apiId: string;
  apiHash: string;
}): TelegramCredentials | null {
  const apiId = /^\d+$/.test(raw.apiId.trim())
    ? Number(raw.apiId.trim())
    : Number.NaN;
  const apiHash = raw.apiHash.trim();
  if (!Number.isSafeInteger(apiId) || apiId <= 0 || !apiHash) {
    return null;
  }
  return { apiId, apiHash };
}

const teleprotoLogin: TelegramLoginDeps = {
  rawCredentials: () => {
    const env = parseEnvSubset(['TELEGRAM_API_ID', 'TELEGRAM_API_HASH']);
    return { apiId: env.TELEGRAM_API_ID, apiHash: env.TELEGRAM_API_HASH };
  },
  login: async ({ apiId, apiHash }, io) => {
    const session = new StringSession('');
    const client = new TelegramClient(session, apiId, apiHash, {
      baseLogger: new TeleprotoLogger(LogLevel.NONE),
      connectionRetries: 3,
      reconnectRetries: 3,
      retryDelay: 1_000,
      timeout: 10,
    });
    client.setLogLevel(LogLevel.NONE);
    try {
      await client.start({
        phoneNumber: () => promptVisible('Telegram phone number: '),
        phoneCode: (isCodeViaApp?: boolean) =>
          promptSecret(
            isCodeViaApp
              ? 'Telegram login code from app: '
              : 'Telegram login code: ',
          ),
        password: (hint?: string) =>
          promptSecret(
            hint
              ? `Telegram 2FA password (${hint}): `
              : 'Telegram 2FA password: ',
          ),
        onError: (error) => {
          io.stderr(`Telegram login error: ${error.message}`);
        },
      });
      return session.save();
    } finally {
      await client.disconnect();
    }
  },
};

class MutedOutput extends Writable {
  override _write(
    _chunk: unknown,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    callback();
  }
}

async function promptVisible(message: string): Promise<string> {
  const reader = createInterface({ input: stdin, output: stderr });
  try {
    return (await reader.question(message)).trim();
  } finally {
    reader.close();
  }
}

async function promptSecret(message: string): Promise<string> {
  stderr.write(message);
  const reader = createInterface({
    input: stdin,
    output: new MutedOutput(),
    terminal: true,
  });
  try {
    return (await reader.question('')).trim();
  } finally {
    reader.close();
    stderr.write('\n');
  }
}
