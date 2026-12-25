import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../../common/config/app-config.service';
import {
  loadConfiguration,
  type AppConfigShape,
} from '../../../common/config/configuration';
import { parseRegionGeoSeed } from '../../../database/seed/parsers/region-geo.parser';
import { loadRegionSeedFeatures } from '../../../database/seed/region-geo-seed.loader';
import {
  isOfficialSourceSeed,
  loadSourceSeeds,
} from '../../../database/seed/source-seed.loader';
import { resolveSeedDir } from '../../../database/seed/seed-files';
import { seededLocationAliasIndexService } from '../../../geo/testing/seeded-location-alias-index.fixture';
import { RagTextCanonicalizer } from '../../rag-text-canonicalizer';
import {
  currentRagCompatibility,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from '../../rag.constants';
import { LABELED_MESSAGES_FILE } from '../corpus-bootstrap.service';
import { corpusDatasetSourceId } from '../corpus-sources';
import type { CorpusPlanContext } from '../corpus-plan';
import { CorpusUnderstanding } from '../corpus-understanding';

/** The committed labeled-message file. */
export function labeledMessagesSeedText(): string {
  return readFileSync(resolve(resolveSeedDir(), LABELED_MESSAGES_FILE), 'utf8');
}

/** Default configuration (no `.env`), as the CLI would read it. */
export function defaultAppConfig(): AppConfig {
  return new AppConfig(
    new ConfigService<AppConfigShape, true>(
      loadConfiguration({
        POSTGRES_USER: 'u',
        POSTGRES_PASSWORD: 'p',
        POSTGRES_DB: 'd',
      }),
    ),
  );
}

/**
 * A corpus plan context over the seed directory alone, with region codes as
 * region ids (the seeded location index uses them too): the labeled file can
 * be planned, and its labels validated, without a database.
 */
export function seededCorpusPlanContext(
  datasetVersion = 'spec-corpus',
): CorpusPlanContext {
  const features = loadRegionSeedFeatures();
  if (!features) {
    throw new Error('The region seed is missing from the seed directory.');
  }
  const regionCodes = new Set(
    parseRegionGeoSeed(features).regions.map((region) => region.code),
  );
  const sources = new Map(
    loadSourceSeeds().map((seed) => [
      seed.externalId,
      {
        externalId: seed.externalId,
        type: seed.type,
        trustWeight: seed.trustWeight,
        isOfficial: isOfficialSourceSeed(seed),
        defaultRegionId: seed.defaultRegionCode,
      },
    ]),
  );
  return {
    datasetVersion,
    understanding: new CorpusUnderstanding(
      seededLocationAliasIndexService(),
      defaultAppConfig(),
    ),
    canonicalizer: new RagTextCanonicalizer(),
    regionIdOf: (code) => (regionCodes.has(code) ? code : null),
    sources,
    datasetSourceIdOf: (externalId) =>
      corpusDatasetSourceId(datasetVersion, externalId),
    expectedVersions: currentRagCompatibility({
      embeddingModel: DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    }),
    embeddingProvider: 'local-transformers',
  };
}
