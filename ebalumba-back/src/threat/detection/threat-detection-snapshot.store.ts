import {
  CompiledThreatDetectionSnapshot,
  compileThreatDetectionSnapshot,
} from './threat-detection-rule-compiler';
import { parseEnvSubset } from '../../common/config/env.schema';
import { loadThreatDetectionRuleSeeds } from './threat-detection-rule.loader';

/**
 * Process-wide read model of the compiled detection rules, for the pure
 * text-matching functions in `processing/dictionaries` and
 * `processing/unknown-mentions`, which run inside graph nodes and helpers
 * that have no injector to reach `ThreatDetectionRuleRegistry` through.
 *
 * One writer: `ThreatDetectionRuleRegistry.reload()` publishes every snapshot
 * it accepts here (enforced by `threat-detection-snapshot.store.spec.ts`).
 * Readers only call `getActiveThreatDetectionSnapshot()`. Until the registry
 * has loaded, readers get the snapshot compiled from the seed files of
 * `SEED_DIR`.
 */
let activeSnapshot: CompiledThreatDetectionSnapshot | null = null;
let seedSnapshot: CompiledThreatDetectionSnapshot | null = null;

export function getActiveThreatDetectionSnapshot(): CompiledThreatDetectionSnapshot {
  if (activeSnapshot) {
    return activeSnapshot;
  }
  if (!seedSnapshot) {
    seedSnapshot = compileThreatDetectionSnapshot(
      loadThreatDetectionRuleSeeds(parseEnvSubset(['SEED_DIR']).SEED_DIR),
    );
  }
  return seedSnapshot;
}

/** Publishes the registry's accepted snapshot; called by the registry only. */
export function setActiveThreatDetectionSnapshot(
  snapshot: CompiledThreatDetectionSnapshot,
): void {
  activeSnapshot = snapshot;
}

/** Drops the published snapshot so readers fall back to the seed files (specs). */
export function resetActiveThreatDetectionSnapshot(): void {
  activeSnapshot = null;
}
