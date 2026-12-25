import { SignalKind, ThreatAction } from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import { evidenceObservedAt } from './evidence-time';

export function isRetractableThreatSignal(signal: Signal): boolean {
  return (
    signal.kind === SignalKind.THREAT &&
    signal.action !== ThreatAction.END &&
    signal.retractedAt == null
  );
}

export function isConfirmingThreatEvidence(signal: Signal): boolean {
  return (
    signal.kind === SignalKind.THREAT &&
    (signal.action === ThreatAction.START ||
      signal.action === ThreatAction.UPDATE) &&
    signal.retractedAt == null
  );
}

export interface ConfirmingEvidence {
  evidence: ThreatEventEvidence;
  signal: Signal;
}

export function confirmingEvidenceOf(
  rows: ThreatEventEvidence[],
  signals: Signal[],
): ConfirmingEvidence[] {
  const byId = new Map(signals.map((signal) => [signal.id, signal]));
  const remaining: ConfirmingEvidence[] = [];
  for (const evidence of rows) {
    const signal = byId.get(evidence.signalId);
    if (!signal || !isConfirmingThreatEvidence(signal)) {
      continue;
    }
    remaining.push({ evidence, signal });
  }
  remaining.sort(compareConfirmingEvidenceTime);
  return remaining;
}

/**
 * Latest observation time of the remaining evidence: the publication time
 * of the newest source message (the time aggregation recorded for it).
 */
export function lastEvidenceAtFrom(
  remaining: ConfirmingEvidence[],
): Date | null {
  if (remaining.length === 0) {
    return null;
  }
  const last = remaining[remaining.length - 1];
  return last ? evidenceTime(last) : null;
}

export function movementDirectionFrom(remaining: ConfirmingEvidence[]) {
  for (let index = remaining.length - 1; index >= 0; index -= 1) {
    const direction = remaining[index]?.signal.movementDirection;
    if (direction) {
      return direction;
    }
  }
  return null;
}

export function independentSourceConfidences(
  remaining: ConfirmingEvidence[],
): number[] {
  const latestBySource = new Map<string, ConfirmingEvidence>();
  for (const item of remaining) {
    latestBySource.set(item.evidence.sourceId, item);
  }
  return [...latestBySource.values()].map(
    (item) => item.signal.totalConfidence,
  );
}

function compareConfirmingEvidenceTime(
  left: ConfirmingEvidence,
  right: ConfirmingEvidence,
): number {
  const delta = evidenceTime(left).getTime() - evidenceTime(right).getTime();
  if (delta !== 0) {
    return delta;
  }
  return left.evidence.id.localeCompare(right.evidence.id);
}

/**
 * When the evidence was observed: its source message's publication time
 * (signals loaded with `rawMessage`), else the evidence row's insert time.
 */
function evidenceTime({ evidence, signal }: ConfirmingEvidence): Date {
  const insertedAt =
    evidence.createdAt instanceof Date
      ? evidence.createdAt
      : new Date(evidence.createdAt ?? 0);
  return evidenceObservedAt(signal, insertedAt);
}
