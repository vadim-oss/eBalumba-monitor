import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { FileLogSink } from './file-log-sink';

describe('FileLogSink', () => {
  let dir: string;
  const sinks: FileLogSink[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ebalumba-logs-'));
  });

  afterEach(() => {
    for (const sink of sinks.splice(0)) {
      sink.close();
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function sink(maxBytes: number, maxFiles: number): FileLogSink {
    const created = new FileLogSink({
      path: join(dir, 'nested', 'backend.log'),
      maxBytes,
      maxFiles,
      flushIntervalMs: 60_000,
    });
    sinks.push(created);
    return created;
  }

  it('writes lines to the file, creating its folder', () => {
    const log = sink(1024, 2);
    log.write('{"level":"info","message":"one"}');
    log.write('{"level":"warn","message":"two"}');
    log.flush();

    expect(readFileSync(join(dir, 'nested', 'backend.log'), 'utf8')).toBe(
      '{"level":"info","message":"one"}\n{"level":"warn","message":"two"}\n',
    );
  });

  it('rotates by size and keeps only the configured number of old files', () => {
    const log = sink(25, 2);
    for (const word of [
      'first-line-xxxxxxxx',
      'second-line-xxxxxxx',
      'third-line-xxxxxxxx',
      'fourth-line-xxxxxxx',
    ]) {
      log.write(word);
      log.flush();
    }
    const path = join(dir, 'nested', 'backend.log');

    expect(readFileSync(path, 'utf8')).toBe('fourth-line-xxxxxxx\n');
    expect(readFileSync(`${path}.1`, 'utf8')).toBe('third-line-xxxxxxxx\n');
    expect(readFileSync(`${path}.2`, 'utf8')).toBe('second-line-xxxxxxx\n');
    expect(existsSync(`${path}.3`)).toBe(false);
  });
});
