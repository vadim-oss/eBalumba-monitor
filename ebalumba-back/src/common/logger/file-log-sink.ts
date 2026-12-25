import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'fs';
import { dirname } from 'path';

export interface FileLogSinkOptions {
  path: string;
  maxBytes: number;
  /** Rotated files kept next to the current one: `<path>.1` … `<path>.N`. */
  maxFiles: number;
  flushIntervalMs?: number;
}

const MAX_BUFFERED_LINES = 500;

/**
 * Appends log lines to a file so incidents can be read afterwards. Lines are buffered and written once
 * a second; the file rotates by size. A file error disables the sink
 * instead of breaking the backend.
 */
export class FileLogSink {
  private buffer: string[] = [];
  private size = 0;
  private disabled = false;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly options: FileLogSinkOptions) {
    try {
      mkdirSync(dirname(options.path), { recursive: true });
      this.size = existsSync(options.path) ? statSync(options.path).size : 0;
    } catch (error) {
      this.disable(error);
    }
    this.timer = setInterval(
      () => this.flush(),
      options.flushIntervalMs ?? 1000,
    );
    this.timer.unref?.();
    process.once('exit', () => this.flush());
  }

  write(line: string): void {
    if (this.disabled) {
      return;
    }
    this.buffer.push(line.endsWith('\n') ? line : `${line}\n`);
    if (this.buffer.length >= MAX_BUFFERED_LINES) {
      this.flush();
    }
  }

  flush(): void {
    if (this.disabled || this.buffer.length === 0) {
      return;
    }
    const data = this.buffer.join('');
    this.buffer = [];
    const bytes = Buffer.byteLength(data);
    try {
      if (this.size > 0 && this.size + bytes > this.options.maxBytes) {
        this.rotate();
      }
      appendFileSync(this.options.path, data);
      this.size += bytes;
    } catch (error) {
      this.disable(error);
    }
  }

  close(): void {
    clearInterval(this.timer);
    this.flush();
  }

  private rotate(): void {
    const { path, maxFiles } = this.options;
    const oldest = `${path}.${maxFiles}`;
    if (existsSync(oldest)) {
      rmSync(oldest);
    }
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      const from = `${path}.${index}`;
      if (existsSync(from)) {
        renameSync(from, `${path}.${index + 1}`);
      }
    }
    if (maxFiles >= 1) {
      renameSync(path, `${path}.1`);
    } else {
      rmSync(path);
    }
    this.size = 0;
  }

  private disable(error: unknown): void {
    this.disabled = true;
    this.buffer = [];
    process.stderr.write(
      `${JSON.stringify({
        ts: new Date().toISOString(),
        level: 'error',
        context: 'FileLogSink',
        message: `log file disabled (${this.options.path}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      })}\n`,
    );
  }
}
