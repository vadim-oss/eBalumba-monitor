import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { OfficialAlertWebhookController } from './official-alert-webhook.controller';
import type {
  OfficialAlertWebhookOutcome,
  WebhookOfficialAlertProvider,
} from './providers/webhook-official-alert.provider';

function createController(outcome: OfficialAlertWebhookOutcome) {
  const receive = jest.fn(() => Promise.resolve(outcome));
  const controller = new OfficialAlertWebhookController({
    receive,
  } as unknown as WebhookOfficialAlertProvider);
  return { controller, receive };
}

const request = {
  rawBody: Buffer.from('[{"regionCode":"LAKESHIRE"}]', 'utf8'),
} as RawBodyRequest<Request>;

describe('OfficialAlertWebhookController', () => {
  it('passes the raw body and signature headers to the provider', async () => {
    const { controller, receive } = createController({
      status: 'accepted',
      changedRegionCodes: ['LAKESHIRE'],
      skippedRegionCodes: [],
    });

    await expect(
      controller.receive(request, 'abc', '1759752000'),
    ).resolves.toEqual({
      changedRegionCodes: ['LAKESHIRE'],
      skippedRegionCodes: [],
    });
    expect(receive).toHaveBeenCalledWith({
      rawBody: '[{"regionCode":"LAKESHIRE"}]',
      signature: 'abc',
      timestamp: '1759752000',
    });
  });

  it('answers 400 without consulting the provider when the raw body is missing', async () => {
    const { controller, receive } = createController({ status: 'disabled' });

    await expect(
      controller.receive({} as RawBodyRequest<Request>, 'abc', '1759752000'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(receive).not.toHaveBeenCalled();
  });

  it('maps provider outcomes onto HTTP errors', async () => {
    await expect(
      createController({ status: 'disabled' }).controller.receive(request),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      createController({
        status: 'unauthorized',
        reason: 'stale_timestamp',
      }).controller.receive(request),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      createController({
        status: 'invalid',
        message: 'level is required',
      }).controller.receive(request),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
