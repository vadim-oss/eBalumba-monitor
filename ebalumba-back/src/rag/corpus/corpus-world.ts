import type { DataSource } from 'typeorm';
import type { AppConfig } from '../../common/config/app-config.service';
import { SourceType } from '../../common/enums';
import { Region } from '../../geo/entities/region.entity';
import type { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import { Source } from '../../source/entities/source.entity';
import type { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import { currentRagCompatibility } from '../rag.constants';
import type { CorpusPlanContext } from './corpus-plan';
import { corpusDatasetSourceId } from './corpus-sources';
import {
  CorpusUnderstanding,
  type CorpusSourceProfile,
} from './corpus-understanding';

/** The seeded world is missing: the backend has not migrated and seeded this database. */
class CorpusWorldMissingError extends Error {
  override readonly name = 'CorpusWorldMissingError';
}

/**
 * The plan context over a seeded database: stored region ids by seed code,
 * the seeded (non-dataset) sources, the live location index and the code
 * versions the corpus is stored under. Reads only.
 */
export async function loadCorpusPlanContext(input: {
  dataSource: DataSource;
  aliasIndex: LocationAliasIndexService;
  appConfig: AppConfig;
  canonicalizer: RagTextCanonicalizer;
  datasetVersion: string;
}): Promise<CorpusPlanContext> {
  const regions = await input.dataSource
    .getRepository(Region)
    .find({ select: { id: true, code: true } });
  const regionIds = new Map(
    regions.flatMap((region) =>
      region.code ? [[region.code, region.id] as const] : [],
    ),
  );
  if (regionIds.size === 0) {
    throw new CorpusWorldMissingError(
      'The database has no regions: start the backend once (it applies the migrations and seeds Arcadia), then run the bootstrap again.',
    );
  }
  const sources = await input.dataSource.getRepository(Source).find();
  const profiles = new Map<string, CorpusSourceProfile>(
    sources
      .filter(
        (source) => source.type !== SourceType.DATASET && source.externalId,
      )
      .map((source) => [
        source.externalId as string,
        {
          externalId: source.externalId as string,
          type: source.type,
          trustWeight: source.trustWeight,
          isOfficial: source.isOfficial,
          defaultRegionId: source.defaultRegionId,
        },
      ]),
  );
  return {
    datasetVersion: input.datasetVersion,
    understanding: new CorpusUnderstanding(input.aliasIndex, input.appConfig),
    canonicalizer: input.canonicalizer,
    regionIdOf: (code) => regionIds.get(code) ?? null,
    sources: profiles,
    datasetSourceIdOf: (externalId) =>
      corpusDatasetSourceId(input.datasetVersion, externalId),
    expectedVersions: currentRagCompatibility({
      embeddingModel: input.appConfig.ai.embeddingModel(),
      embeddingDimensions: input.appConfig.ai.embeddingDimensions(),
    }),
    embeddingProvider: input.appConfig.ai.embeddingProviderName(),
  };
}
