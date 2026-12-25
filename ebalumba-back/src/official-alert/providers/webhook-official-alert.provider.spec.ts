import { Logger } from '@nestjs/common';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import type { AppConfig } from '../../common/config/app-config.service';
import type { OfficialAlertService } from '../official-alert.service';
import { OfficialAlertChange } from '../official-region-alert.interface';
import { signOfficialAlertWebhook } from './official-alert-webhook-signature';
import { WebhookOfficialAlertProvider } from './webhook-official-alert.provider';

const SECRET = 'arcadia-shared-secret';
const NOW = new Date('2026-10-06T12:00:00.000Z');
const TIMESTAMP = String(NOW.getTime() / 1000);

function createProvider(secret = SECRET) {
  const upsert = jest.fn((changes: OfficialAlertChange[]) =>
    Promise.resolve({
      changedRegionCodes: changes
        .filter((item) => item.regionCode !== 'ATLANTIS')
        .map((item) => item.regionCode),
      skippedRegionCodes: changes
        .filter((item) => item.regionCode === 'ATLANTIS')
        .map((item) => item.regionCode),
    }),
  );
  const regionCodesWithoutAlerts = jest.fn((codes: string[]) =>
    Promise.resolve(codes.filter((code) => code === 'ARCADIA')),
  );
  const appConfig = { officialAlert: { webhookSecret: () => secret } };
  const provider = new WebhookOfficialAlertProvider(
    { upsert, regionCodesWithoutAlerts } as unknown as OfficialAlertService,
    appConfig as unknown as AppConfig,
  );
  return { provider, upsert };
}

function signedRequest(body: unknown, secret = SECRET) {
  const rawBody = JSON.stringify(body);
  return {
    rawBody,
    timestamp: TIMESTAMP,
    signature: signOfficialAlertWebhook(secret, TIMESTAMP, rawBody),
  };
}

const LAKESHIRE_RED = {
  regionCode: 'LAKESHIRE',
  alertType: 'SEVERE_WEATHER',
  level: 'RED',
  active: true,
  occurredAt: '2026-10-06T11:59:30Z',
};

describe('WebhookOfficialAlertProvider', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('refuses to start without a secret', async () => {
    const { provider } = createProvider('');
    await expect(provider.start()).rejects.toThrow(
      /OFFICIAL_ALERT_WEBHOOK_SECRET is required/,
    );
  });

  it('reports disabled until started and after stop', async () => {
    const { provider, upsert } = createProvider();
    const request = signedRequest([LAKESHIRE_RED]);

    expect(await provider.receive(request, NOW)).toEqual({
      status: 'disabled',
    });
    await provider.start();
    await provider.stop();
    expect(await provider.receive(request, NOW)).toEqual({
      status: 'disabled',
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('applies a correctly signed payload through the service', async () => {
    const { provider, upsert } = createProvider();
    await provider.start();

    const outcome = await provider.receive(
      signedRequest([
        LAKESHIRE_RED,
        {
          regionCode: 'ATLANTIS',
          alertType: 'FLOOD',
          active: false,
          occurredAt: '2026-10-06T11:59:30+00:00',
        },
      ]),
      NOW,
    );

    expect(outcome).toEqual({
      status: 'accepted',
      changedRegionCodes: ['LAKESHIRE'],
      skippedRegionCodes: ['ATLANTIS'],
    });
    expect(upsert).toHaveBeenCalledWith(
      [
        {
          regionCode: 'LAKESHIRE',
          alertType: OfficialAlertType.SEVERE_WEATHER,
          level: OfficialAlertLevel.RED,
          active: true,
          occurredAt: new Date('2026-10-06T11:59:30Z'),
        },
        {
          regionCode: 'ATLANTIS',
          alertType: OfficialAlertType.FLOOD,
          level: null,
          active: false,
          occurredAt: new Date('2026-10-06T11:59:30Z'),
        },
      ],
      'webhook',
    );
  });

  it('rejects a wrong secret, a stale timestamp and a tampered body', async () => {
    const { provider, upsert } = createProvider();
    await provider.start();

    const wrongSecret = signedRequest([LAKESHIRE_RED], 'wrong-secret');
    expect(await provider.receive(wrongSecret, NOW)).toEqual({
      status: 'unauthorized',
      reason: 'invalid_signature',
    });

    const stale = signedRequest([LAKESHIRE_RED]);
    expect(
      await provider.receive(stale, new Date(NOW.getTime() + 301_000)),
    ).toEqual({ status: 'unauthorized', reason: 'stale_timestamp' });

    const tampered = signedRequest([LAKESHIRE_RED]);
    tampered.rawBody = tampered.rawBody.replace('RED', 'YELLOW');
    expect(await provider.receive(tampered, NOW)).toEqual({
      status: 'unauthorized',
      reason: 'invalid_signature',
    });

    expect(upsert).not.toHaveBeenCalled();
  });

  it('rejects a signed but invalid payload', async () => {
    const { provider, upsert } = createProvider();
    await provider.start();

    const missingLevel = await provider.receive(
      signedRequest([{ ...LAKESHIRE_RED, level: undefined }]),
      NOW,
    );
    expect(missingLevel.status).toBe('invalid');

    const notArray = await provider.receive(signedRequest(LAKESHIRE_RED), NOW);
    expect(notArray.status).toBe('invalid');

    const notJson = signedRequest([]);
    notJson.rawBody = 'not json';
    notJson.signature = signOfficialAlertWebhook(SECRET, TIMESTAMP, 'not json');
    expect(await provider.receive(notJson, NOW)).toEqual({
      status: 'invalid',
      message: 'Body is not valid JSON',
    });

    expect(upsert).not.toHaveBeenCalled();
  });

  it('rejects a change on the country code, which covers no region', async () => {
    const { provider, upsert } = createProvider();
    await provider.start();

    const outcome = await provider.receive(
      signedRequest([
        LAKESHIRE_RED,
        { ...LAKESHIRE_RED, regionCode: 'ARCADIA' },
      ]),
      NOW,
    );

    expect(outcome).toEqual({
      status: 'invalid',
      message: 'regionCode must name a state, district or community: ARCADIA',
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});
