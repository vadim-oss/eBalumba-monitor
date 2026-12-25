import { createServer, type IncomingMessage, type Server } from 'http';
import type { AddressInfo } from 'net';
import { verifyOfficialAlertWebhookSignature } from '../official-alert/providers/official-alert-webhook-signature';
import {
  HttpScenarioApi,
  ScenarioHttpError,
  ScenarioNetworkError,
} from './http-scenario-api';

interface Received {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

describe('HttpScenarioApi', () => {
  let server: Server;
  let baseUrl = '';
  const received: Received[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      request.on('end', () => {
        received.push({
          method: request.method ?? '',
          url: request.url ?? '',
          headers: request.headers,
          body,
        });
        const json = (status: number, payload: unknown) => {
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(JSON.stringify(payload));
        };
        if (request.url === '/api/v1/demo/messages') {
          return json(200, {
            rawMessageId: 'raw-1',
            processingStatus: 'PROCESSED',
          });
        }
        if (request.url === '/api/v1/threats/current') {
          return request.socket.destroy();
        }
        if (request.url === '/api/v1/regions') {
          return json(200, { items: [{ id: 'r1', code: 'RIVERTON' }] });
        }
        if (request.url === '/api/v1/official-alerts/webhook') {
          const valid = verifyOfficialAlertWebhookSignature({
            secret: 'secret',
            rawBody: body,
            signature: request.headers['x-signature'] as string,
            timestamp: request.headers['x-timestamp'] as string,
            now: new Date(),
          }).valid;
          return valid
            ? json(200, {
                changedRegionCodes: ['HIGHMOOR'],
                skippedRegionCodes: [],
              })
            : json(401, { message: 'Invalid webhook signature' });
        }
        return json(404, { message: 'Not Found' });
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    received.length = 0;
  });

  it('posts demo messages as JSON and unwraps the region catalogue', async () => {
    const api = new HttpScenarioApi(baseUrl);

    await expect(
      api.postMessage({
        sourceExternalId: 'northfield-watch',
        externalMessageId: 's1-tornado',
        text: 'Tornado spotted near Riverton',
      }),
    ).resolves.toEqual({
      rawMessageId: 'raw-1',
      processingStatus: 'PROCESSED',
    });
    await expect(api.regions()).resolves.toEqual([
      { id: 'r1', code: 'RIVERTON' },
    ]);

    expect(received[0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/demo/messages',
      body: JSON.stringify({
        sourceExternalId: 'northfield-watch',
        externalMessageId: 's1-tornado',
        text: 'Tornado spotted near Riverton',
      }),
    });
    expect(received[0].headers['content-type']).toBe('application/json');
  });

  it('turns a non-2xx answer into a ScenarioHttpError', async () => {
    const api = new HttpScenarioApi(baseUrl);

    const error = await api
      .messageRun('missing')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ScenarioHttpError);
    expect(error).toMatchObject({ status: 404, method: 'GET' });
  });

  it('signs webhook deliveries the way the backend verifies them', async () => {
    const api = new HttpScenarioApi(baseUrl);
    const changes = [
      {
        regionCode: 'HIGHMOOR',
        alertType: 'WILDFIRE',
        level: 'RED',
        active: true,
        occurredAt: '2026-10-08T00:00:00.000Z',
      },
    ];

    await expect(
      api.sendOfficialAlertWebhook(changes, 'secret'),
    ).resolves.toEqual({ status: 200, changedRegionCodes: ['HIGHMOOR'] });
    await expect(
      api.sendOfficialAlertWebhook(changes, 'secret', '0'.repeat(64)),
    ).resolves.toEqual({ status: 401, changedRegionCodes: [] });
  });

  it('names the request and the network cause when no answer arrives', async () => {
    const api = new HttpScenarioApi(baseUrl);

    const error = await api.currentThreats().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ScenarioNetworkError);
    expect((error as Error).message).toMatch(
      /^GET \/threats\/current -> no answer: other side closed/,
    );
  });
});
