import { Test } from '@nestjs/testing';
import { AppConfig } from '../../common/config/app-config.service';
import type { OfficialAlertProviderKind } from '../../common/config/official-alert-provider-kind';
import { OfficialAlertService } from '../official-alert.service';
import { CompositeOfficialAlertProvider } from './composite-official-alert.provider';
import { DemoOfficialAlertProvider } from './demo-official-alert.provider';
import { DisabledOfficialAlertProvider } from './disabled-official-alert.provider';
import {
  createOfficialAlertProvider,
  officialAlertProviderFactory,
  officialAlertWebhookEnabled,
} from './official-alert-provider.factory';
import {
  OFFICIAL_ALERT_PROVIDER,
  OfficialAlertProvider,
} from './official-alert-provider.interface';
import { WebhookOfficialAlertProvider } from './webhook-official-alert.provider';

function stub(name: string): OfficialAlertProvider {
  return {
    name,
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  };
}

describe('createOfficialAlertProvider', () => {
  const candidates = {
    demo: stub('demo'),
    webhook: stub('webhook'),
    none: stub('none'),
  };

  it.each<OfficialAlertProviderKind>(['demo', 'webhook', 'none'])(
    'selects the %s provider',
    (kind) => {
      expect(createOfficialAlertProvider(kind, candidates).name).toBe(kind);
    },
  );

  it('runs the demo timeline and the webhook together when a secret is set', () => {
    const provider = createOfficialAlertProvider('demo', candidates, 'secret');

    expect(provider).toBeInstanceOf(CompositeOfficialAlertProvider);
    expect(provider.name).toBe('demo+webhook');
  });

  it.each<OfficialAlertProviderKind>(['webhook', 'none'])(
    'keeps the %s provider alone even with a secret',
    (kind) => {
      expect(createOfficialAlertProvider(kind, candidates, 'secret').name).toBe(
        kind,
      );
    },
  );

  it('throws for a kind without a candidate', () => {
    expect(() =>
      createOfficialAlertProvider(
        'polling' as OfficialAlertProviderKind,
        candidates,
      ),
    ).toThrow(/Unknown official alert provider: polling/);
  });
});

describe('officialAlertWebhookEnabled', () => {
  it.each<[OfficialAlertProviderKind, string, boolean]>([
    ['webhook', 'secret', true],
    ['demo', 'secret', true],
    ['demo', '', false],
    ['demo', '   ', false],
    ['none', 'secret', false],
  ])('%s with secret %j -> %s', (kind, secret, expected) => {
    expect(officialAlertWebhookEnabled(kind, secret)).toBe(expected);
  });
});

describe('OFFICIAL_ALERT_PROVIDER wiring', () => {
  async function resolveProvider(
    kind: OfficialAlertProviderKind,
    webhookSecret = '',
  ) {
    const appConfig = {
      officialAlert: {
        provider: () => kind,
        demoLoopSec: () => 600,
        webhookSecret: () => webhookSecret,
      },
      seed: { dir: () => undefined },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        { provide: AppConfig, useValue: appConfig },
        { provide: OfficialAlertService, useValue: { upsert: jest.fn() } },
        DemoOfficialAlertProvider,
        WebhookOfficialAlertProvider,
        DisabledOfficialAlertProvider,
        officialAlertProviderFactory,
      ],
    }).compile();
    return moduleRef.get<OfficialAlertProvider>(OFFICIAL_ALERT_PROVIDER);
  }

  it('builds the demo, webhook and null-object strategies from config', async () => {
    expect(await resolveProvider('demo')).toBeInstanceOf(
      DemoOfficialAlertProvider,
    );
    expect(await resolveProvider('demo', 'secret')).toBeInstanceOf(
      CompositeOfficialAlertProvider,
    );
    expect(await resolveProvider('webhook', 'secret')).toBeInstanceOf(
      WebhookOfficialAlertProvider,
    );
    expect(await resolveProvider('none')).toBeInstanceOf(
      DisabledOfficialAlertProvider,
    );
  });
});
