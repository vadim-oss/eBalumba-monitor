import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ThreatDetectionRule } from '../entities/threat-detection-rule.entity';
import {
  CompiledThreatDetectionSnapshot,
  compileThreatDetectionRules,
} from './threat-detection-rule-compiler';
import {
  getActiveThreatDetectionSnapshot,
  setActiveThreatDetectionSnapshot,
} from './threat-detection-snapshot.store';

/**
 * Compiled snapshot of the enabled detection rules. Loaded by the rules seed
 * step at startup (and on every later sync); until then, and when a reload
 * fails, finds no enabled rule or produces invalid rules, the last good
 * snapshot is served.
 */
@Injectable()
export class ThreatDetectionRuleRegistry {
  private readonly logger = new Logger(ThreatDetectionRuleRegistry.name);
  private snapshot: CompiledThreatDetectionSnapshot | null = null;

  constructor(
    @InjectRepository(ThreatDetectionRule)
    private readonly rules: Repository<ThreatDetectionRule>,
  ) {}

  getSnapshot(): CompiledThreatDetectionSnapshot {
    return this.snapshot ?? getActiveThreatDetectionSnapshot();
  }

  async reload(): Promise<CompiledThreatDetectionSnapshot> {
    const previous = this.snapshot ?? getActiveThreatDetectionSnapshot();
    try {
      const rows = await this.rules.find({
        where: { enabled: true },
      });
      if (rows.length === 0) {
        // No enabled rule at all is treated like an invalid reload, on the
        // first load and on every later one: detection keeps the snapshot it
        // has (the seed-file snapshot before the first accepted load).
        this.logger.warn(
          JSON.stringify({ event: 'threat_detection_rules_reload_empty' }),
        );
        this.snapshot = previous;
        setActiveThreatDetectionSnapshot(previous);
        return previous;
      }
      const compiled = compileThreatDetectionRules(rows);
      if (compiled.errors.length > 0) {
        for (const error of compiled.errors) {
          this.logger.warn(
            JSON.stringify({
              event: 'threat_detection_rule_invalid',
              ruleId: error.id,
              code: error.code,
            }),
          );
        }
        this.logger.warn(
          JSON.stringify({
            event: 'threat_detection_rules_reload_rejected',
            invalidRules: compiled.errors.length,
          }),
        );
        this.snapshot = previous;
        setActiveThreatDetectionSnapshot(previous);
        return previous;
      }
      this.snapshot = compiled.snapshot;
      setActiveThreatDetectionSnapshot(compiled.snapshot);
      this.logger.debug(
        JSON.stringify({
          event: 'threat_detection_rules_reloaded',
          rules: compiled.snapshot.all.length,
        }),
      );
      return compiled.snapshot;
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'threat_detection_rules_reload_failed',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      this.snapshot = previous;
      setActiveThreatDetectionSnapshot(previous);
      return previous;
    }
  }
}
