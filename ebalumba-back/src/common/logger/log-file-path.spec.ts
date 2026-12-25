import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { BACKEND_ROOT } from '../backend-root';
import { resolveLogFilePath } from './log-file-path';

describe('resolveLogFilePath', () => {
  it.each([undefined, null, '', '   '])(
    'returns null for %p, so logs go to stdout only',
    (value) => {
      expect(resolveLogFilePath(value)).toBeNull();
    },
  );

  it('resolves a relative path from the backend root, not the working directory', () => {
    expect(resolveLogFilePath('./logs/backend.log')).toBe(
      resolve(BACKEND_ROOT, 'logs', 'backend.log'),
    );
    expect(resolveLogFilePath('logs/backend.log', '/srv/app')).toBe(
      resolve('/srv/app', 'logs', 'backend.log'),
    );
  });

  it('trims surrounding whitespace before resolving', () => {
    expect(resolveLogFilePath('  logs/backend.log ', '/srv/app')).toBe(
      resolve('/srv/app', 'logs', 'backend.log'),
    );
  });

  it('keeps an absolute path unchanged', () => {
    const absolute = resolve('/var/log/ebalumba/backend.log');
    expect(resolveLogFilePath(absolute, '/srv/app')).toBe(absolute);
  });

  it('anchors on the backend package folder', () => {
    expect(isAbsolute(BACKEND_ROOT)).toBe(true);
    expect(existsSync(join(BACKEND_ROOT, 'package.json'))).toBe(true);
    expect(existsSync(join(BACKEND_ROOT, 'seeds'))).toBe(true);
  });
});
