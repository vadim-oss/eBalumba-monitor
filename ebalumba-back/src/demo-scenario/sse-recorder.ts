/**
 * Listens to the backend's SSE stream (`GET /stream`) while the scenario runs
 * and counts the event types it receives, so the scenario can check that
 * clients were told about the changes it caused.
 */
export class SseRecorder {
  private readonly counts = new Map<string, number>();
  private readonly abort = new AbortController();
  private consuming: Promise<void> = Promise.resolve();

  constructor(private readonly streamUrl: string) {}

  /** False when the stream could not be opened (the scenario then skips SSE checks). */
  async start(): Promise<boolean> {
    try {
      const response = await fetch(this.streamUrl, {
        headers: { accept: 'text/event-stream' },
        signal: this.abort.signal,
      });
      if (!response.ok || !response.body) {
        return false;
      }
      this.consuming = this.consume(response.body);
      return true;
    } catch {
      return false;
    }
  }

  count(type: string): number {
    return this.counts.get(type) ?? 0;
  }

  async stop(): Promise<void> {
    this.abort.abort();
    await this.consuming;
  }

  private async consume(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const type = sseEventType(block);
          if (type) {
            this.counts.set(type, this.count(type) + 1);
          }
        }
      }
    } catch {
      // Aborted by stop(), or the server closed the stream.
    }
  }
}

/** The `event:` field of one SSE block; `message` when a data block has none. */
export function sseEventType(block: string): string | null {
  let type: string | null = null;
  let hasData = false;
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      type = line.slice('event:'.length).trim();
    } else if (line.startsWith('data:')) {
      hasData = true;
    }
  }
  return type ?? (hasData ? 'message' : null);
}
