import { CompositeOfficialAlertProvider } from './composite-official-alert.provider';
import type { OfficialAlertProvider } from './official-alert-provider.interface';

function recording(name: string, log: string[]): OfficialAlertProvider {
  return {
    name,
    start: () => {
      log.push(`start ${name}`);
      return Promise.resolve();
    },
    stop: () => {
      log.push(`stop ${name}`);
      return Promise.resolve();
    },
  };
}

describe('CompositeOfficialAlertProvider', () => {
  it('starts every provider in order and stops them in reverse order', async () => {
    const log: string[] = [];
    const composite = new CompositeOfficialAlertProvider([
      recording('demo', log),
      recording('webhook', log),
    ]);

    await composite.start();
    await composite.stop();

    expect(composite.name).toBe('demo+webhook');
    expect(log).toEqual([
      'start demo',
      'start webhook',
      'stop webhook',
      'stop demo',
    ]);
  });

  it('fails its start when a part fails, without starting the rest', async () => {
    const log: string[] = [];
    const failing: OfficialAlertProvider = {
      name: 'demo',
      start: () => Promise.reject(new Error('timeline missing')),
      stop: () => Promise.resolve(),
    };
    const composite = new CompositeOfficialAlertProvider([
      failing,
      recording('webhook', log),
    ]);

    await expect(composite.start()).rejects.toThrow('timeline missing');
    expect(log).toEqual([]);
  });
});
