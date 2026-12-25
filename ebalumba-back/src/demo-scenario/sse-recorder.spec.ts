import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { SseRecorder, sseEventType } from './sse-recorder';

describe('sseEventType', () => {
  it('reads the event field of a block', () => {
    expect(
      sseEventType('id: 1\nevent: threat.updated\ndata: {"id":"e1"}'),
    ).toBe('threat.updated');
  });

  it('falls back to message for a data block without event and ignores comments', () => {
    expect(sseEventType('data: {}')).toBe('message');
    expect(sseEventType(': keep-alive')).toBeNull();
  });
});

describe('SseRecorder', () => {
  let server: Server;
  let url = '';

  beforeAll(async () => {
    server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('event: threat.updated\ndata: {}\n\n');
      response.write('event: official-alert.updated\ndata: {}\n\nevent: thr');
      response.write('eat.updated\ndata: {}\n\n');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/stream`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('counts the event types of the stream, also across chunk borders', async () => {
    const recorder = new SseRecorder(url);
    await expect(recorder.start()).resolves.toBe(true);

    for (let i = 0; i < 50 && recorder.count('threat.updated') < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await recorder.stop();

    expect(recorder.count('threat.updated')).toBe(2);
    expect(recorder.count('official-alert.updated')).toBe(1);
    expect(recorder.count('info.updated')).toBe(0);
  });

  it('reports false when the stream cannot be opened', async () => {
    const recorder = new SseRecorder('http://127.0.0.1:1/stream');

    await expect(recorder.start()).resolves.toBe(false);
    await recorder.stop();
  });
});
