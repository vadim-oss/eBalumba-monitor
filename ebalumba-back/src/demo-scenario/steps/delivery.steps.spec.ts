import { sseDeliveryChecks, type SseEventType } from './delivery.steps';

function counts(values: Partial<Record<SseEventType, number>>) {
  return (type: SseEventType) => values[type] ?? 0;
}

describe('sseDeliveryChecks', () => {
  it('fails official-alert.updated with a count of 0 once the webhook step ran', () => {
    const { checks, notes } = sseDeliveryChecks(
      counts({ 'threat.updated': 9, 'info.updated': 1 }),
      { webhookRan: true, infoCreated: true },
    );

    expect(checks).toEqual([
      { label: 'threat.updated was emitted', pass: true, actual: undefined },
      { label: 'info.updated was emitted', pass: true, actual: undefined },
      { label: 'official-alert.updated was emitted', pass: false, actual: '0' },
    ]);
    expect(notes).toEqual([]);
  });

  it('passes every check when each expected type was received', () => {
    const { checks } = sseDeliveryChecks(
      counts({
        'threat.updated': 9,
        'info.updated': 1,
        'official-alert.updated': 2,
      }),
      { webhookRan: true, infoCreated: true },
    );

    expect(checks.every((check) => check.pass)).toBe(true);
  });

  it('fails threat.updated and info.updated at 0 when they were expected', () => {
    const { checks } = sseDeliveryChecks(counts({}), {
      webhookRan: false,
      infoCreated: true,
    });

    expect(checks.map((check) => [check.label, check.pass])).toEqual([
      ['threat.updated was emitted', false],
      ['info.updated was emitted', false],
    ]);
  });

  it('reports an unexpected type as not checked instead of a passing check', () => {
    const { checks, notes } = sseDeliveryChecks(
      counts({ 'threat.updated': 3 }),
      { webhookRan: false, infoCreated: false },
    );

    expect(checks.map((check) => check.label)).toEqual([
      'threat.updated was emitted',
    ]);
    expect(notes).toEqual([
      'info.updated not checked: no step created an info event',
      expect.stringContaining(
        'official-alert.updated not checked: the webhook step was skipped',
      ),
    ]);
  });
});
