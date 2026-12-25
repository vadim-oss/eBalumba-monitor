import { createReadStream } from 'fs';
import { createInterface } from 'readline';

/**
 * Streams the JSON values of a JSONL file, skipping blank lines and a leading
 * BOM. The caller validates each value against its schema.
 */
export async function* readJsonl(path: string): AsyncGenerator<unknown> {
  const lines = createInterface({
    input: createReadStream(path, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const value: unknown = JSON.parse(line.replace(/^\uFEFF/, ''));
    yield value;
  }
}
