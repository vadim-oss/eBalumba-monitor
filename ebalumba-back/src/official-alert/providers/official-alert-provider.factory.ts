import type { FactoryProvider } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import type { OfficialAlertProviderKind } from '../../common/config/official-alert-provider-kind';
import { CompositeOfficialAlertProvider } from './composite-official-alert.provider';
import { DemoOfficialAlertProvider } from './demo-official-alert.provider';
import { DisabledOfficialAlertProvider } from './disabled-official-alert.provider';
import {
  OFFICIAL_ALERT_PROVIDER,
  OfficialAlertProvider,
} from './official-alert-provider.interface';
import { WebhookOfficialAlertProvider } from './webhook-official-alert.provider';

/**
 * Whether `POST /official-alerts/webhook` accepts signed deliveries: always
 * with the webhook provider, and next to the demo timeline once a secret is
 * configured (the demo scenario pushes an alert for a region the timeline
 * does not script). `none` never accepts anything.
 */
export function officialAlertWebhookEnabled(
  kind: OfficialAlertProviderKind,
  webhookSecret: string,
): boolean {
  return (
    kind === 'webhook' || (kind === 'demo' && webhookSecret.trim().length > 0)
  );
}

/**
 * Picks the provider strategy for the configured kind; `demo` with a webhook
 * secret is the demo timeline and the webhook receiver together. Every
 * candidate is a cheap, idle object until `start()`, so building all of them
 * is harmless.
 */
export function createOfficialAlertProvider(
  kind: OfficialAlertProviderKind,
  candidates: Record<OfficialAlertProviderKind, OfficialAlertProvider>,
  webhookSecret = '',
): OfficialAlertProvider {
  const provider = candidates[kind];
  if (!provider) {
    throw new Error(`Unknown official alert provider: ${String(kind)}`);
  }
  if (kind === 'demo' && officialAlertWebhookEnabled(kind, webhookSecret)) {
    return new CompositeOfficialAlertProvider([provider, candidates.webhook]);
  }
  return provider;
}

/** Binds the OFFICIAL_ALERT_PROVIDER token to the strategy selected by the OFFICIAL_ALERT_PROVIDER variable. */
export const officialAlertProviderFactory: FactoryProvider<OfficialAlertProvider> =
  {
    provide: OFFICIAL_ALERT_PROVIDER,
    inject: [
      AppConfig,
      DemoOfficialAlertProvider,
      WebhookOfficialAlertProvider,
      DisabledOfficialAlertProvider,
    ],
    useFactory: (
      config: AppConfig,
      demo: DemoOfficialAlertProvider,
      webhook: WebhookOfficialAlertProvider,
      none: DisabledOfficialAlertProvider,
    ) =>
      createOfficialAlertProvider(
        config.officialAlert.provider(),
        { demo, webhook, none },
        config.officialAlert.webhookSecret(),
      ),
  };
