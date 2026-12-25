import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.service';
import { resolveSeedDir } from '../../../database/seed/seed-files';
import {
  installLanguageDictionary,
  loadLanguageDictionary,
} from '../../../processing/dictionaries/language-dictionary';
import { LocationAliasIndexService } from '../../../geo/location-alias-index.service';
import { ThreatDetectionRuleRegistry } from '../../../threat/detection/threat-detection-rule-registry.service';
import { BootstrapPhase } from '../bootstrap-phase';

/**
 * Installs the language dictionary from `SEED_DIR` and builds the in-memory
 * lookup structures from the freshly seeded tables so the first message does
 * not pay for them. The detection rule registry is
 * reloaded by the rules seed step; this phase only reports its size.
 */
@Injectable()
export class IndexesPhase implements BootstrapPhase {
  readonly name = 'indexes';

  constructor(
    private readonly aliasIndex: LocationAliasIndexService,
    private readonly rules: ThreatDetectionRuleRegistry,
    private readonly appConfig: AppConfig,
  ) {}

  async run(): Promise<string> {
    installLanguageDictionary(
      loadLanguageDictionary(resolveSeedDir(this.appConfig.seed.dir())),
    );
    const aliases = await this.aliasIndex.rebuild();
    const rules = this.rules.getSnapshot().all.length;
    return (
      `Indexes built: ${aliases.phrases} location phrases over ` +
      `${aliases.regions} regions, ${rules} detection rules`
    );
  }
}
