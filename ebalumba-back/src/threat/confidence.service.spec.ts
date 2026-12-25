import { ConfidenceService } from './confidence.service';

describe('ConfidenceService', () => {
  const service = new ConfidenceService();

  it('combines source weight with the weaker of location and threat confidence', () => {
    expect(
      service.calculateSignalConfidence({
        sourceWeight: 0.8,
        locationConfidence: 0.9,
        threatConfidence: 0.5,
      }),
    ).toBeCloseTo(0.4);
  });

  it('lowers totalConfidence when relationConfidence is weaker', () => {
    expect(
      service.calculateSignalConfidence({
        sourceWeight: 0.8,
        locationConfidence: 0.9,
        threatConfidence: 0.5,
        relationConfidence: 0.25,
      }),
    ).toBeCloseTo(0.2);
  });

  it('returns 0 when relationConfidence is 0', () => {
    expect(
      service.calculateSignalConfidence({
        sourceWeight: 1,
        locationConfidence: 1,
        threatConfidence: 1,
        relationConfidence: 0,
      }),
    ).toBe(0);
  });

  it('clamps every factor into 0..1', () => {
    expect(
      service.calculateSignalConfidence({
        sourceWeight: 2,
        locationConfidence: 4,
        threatConfidence: -1,
        relationConfidence: 8,
      }),
    ).toBe(0);
    expect(
      service.calculateSignalConfidence({
        sourceWeight: 2,
        locationConfidence: 4,
        threatConfidence: 4,
        relationConfidence: 8,
      }),
    ).toBe(1);
  });

  it('aggregates independent signal confidences as 1 - product(1 - ci)', () => {
    const value = service.calculateEventConfidence([0.5, 0.5]);
    expect(value).toBeCloseTo(0.75);
  });

  it('returns 0 for an empty evidence set', () => {
    expect(service.calculateEventConfidence([])).toBe(0);
  });
});
