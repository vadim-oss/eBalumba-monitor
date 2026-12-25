import { OfficialAlertProvider } from './official-alert-provider.interface';

/**
 * Runs several providers as one (Composite): all start in order and stop in
 * reverse order. Used for the demo timeline together with the signed webhook
 * receiver, which write different regions through the same
 * `OfficialAlertService.upsert`.
 */
export class CompositeOfficialAlertProvider implements OfficialAlertProvider {
  readonly name: string;

  constructor(private readonly providers: readonly OfficialAlertProvider[]) {
    this.name = providers.map((provider) => provider.name).join('+');
  }

  async start(): Promise<void> {
    for (const provider of this.providers) {
      await provider.start();
    }
  }

  async stop(): Promise<void> {
    for (const provider of [...this.providers].reverse()) {
      await provider.stop();
    }
  }
}
