import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import { OfficialAlertService } from '../official-alert.service';
import { OfficialAlertProvider } from './official-alert-provider.interface';
import {
  OfficialAlertWebhookSignatureFailure,
  verifyOfficialAlertWebhookSignature,
} from './official-alert-webhook-signature';
import { parseOfficialAlertWebhookBody } from './official-alert-webhook.schema';

export interface OfficialAlertWebhookRequest {
  rawBody: string;
  signature: string | undefined;
  timestamp: string | undefined;
}

export type OfficialAlertWebhookOutcome =
  | { status: 'disabled' }
  | { status: 'unauthorized'; reason: OfficialAlertWebhookSignatureFailure }
  | { status: 'invalid'; message: string }
  | {
      status: 'accepted';
      changedRegionCodes: string[];
      skippedRegionCodes: string[];
    };

/**
 * Receives official alert changes pushed by an external system over
 * `POST /api/v1/official-alerts/webhook`. Every request is authenticated with
 * an HMAC-SHA256 signature (shared OFFICIAL_ALERT_WEBHOOK_SECRET) over the
 * timestamp and the raw body, inside a five-minute replay window. The body is
 * validated only after the signature check passes.
 */
@Injectable()
export class WebhookOfficialAlertProvider implements OfficialAlertProvider {
  readonly name = 'webhook';
  private readonly logger = new Logger(WebhookOfficialAlertProvider.name);
  private accepting = false;

  constructor(
    private readonly officialAlerts: OfficialAlertService,
    private readonly appConfig: AppConfig,
  ) {}

  start(): Promise<void> {
    if (this.appConfig.officialAlert.webhookSecret().length === 0) {
      return Promise.reject(
        new Error(
          'OFFICIAL_ALERT_WEBHOOK_SECRET is required when OFFICIAL_ALERT_PROVIDER=webhook',
        ),
      );
    }
    this.accepting = true;
    this.logger.debug(
      JSON.stringify({
        event: 'official_alert_provider_started',
        provider: this.name,
      }),
    );
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.accepting = false;
    return Promise.resolve();
  }

  async receive(
    request: OfficialAlertWebhookRequest,
    now: Date = new Date(),
  ): Promise<OfficialAlertWebhookOutcome> {
    if (!this.accepting) {
      return { status: 'disabled' };
    }

    const verdict = verifyOfficialAlertWebhookSignature({
      secret: this.appConfig.officialAlert.webhookSecret(),
      rawBody: request.rawBody,
      signature: request.signature,
      timestamp: request.timestamp,
      now,
    });
    if (!verdict.valid) {
      this.logRejected(verdict.reason);
      return { status: 'unauthorized', reason: verdict.reason };
    }

    const parsed = parseOfficialAlertWebhookBody(request.rawBody, now);
    if (!parsed.ok) {
      this.logRejected('invalid_payload');
      return { status: 'invalid', message: parsed.message };
    }

    const withoutAlerts = await this.officialAlerts.regionCodesWithoutAlerts(
      parsed.changes.map((change) => change.regionCode),
    );
    if (withoutAlerts.length > 0) {
      this.logRejected('region_without_alerts');
      return {
        status: 'invalid',
        message: `regionCode must name a state, district or community: ${withoutAlerts.join(', ')}`,
      };
    }

    const result = await this.officialAlerts.upsert(parsed.changes, this.name);
    return { status: 'accepted', ...result };
  }

  private logRejected(reason: string): void {
    this.logger.warn(
      JSON.stringify({ event: 'official_alert_webhook_rejected', reason }),
    );
  }
}
