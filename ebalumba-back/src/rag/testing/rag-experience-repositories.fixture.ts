import { In, type DataSource } from 'typeorm';
import { RagQualityStatus } from '../../common/enums';
import type { AppConfig } from '../../common/config/app-config.service';
import { RagExperience } from '../entities/rag-experience.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { RagExperienceQueryRepository } from '../rag-experience.query.repository';
import { RagExperienceWriteRepository } from '../rag-experience.write.repository';
import {
  RagExperiencePromotionRepository,
  type DatasetQualitySyncResult,
} from '../rag-experience.promotion.repository';
import type { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import { RagSchema } from '../rag-schema';

export interface RagExperienceRepositories {
  schema: RagSchema;
  query: RagExperienceQueryRepository;
  write: RagExperienceWriteRepository;
  promotion: RagExperiencePromotionRepository;
  quality: SpecQualityChanges;
}

/**
 * Quality changes the pg specs set up, made through the production dataset
 * quality sync (the corpus bootstrap's path): the rows keep their split and
 * label, only the quality changes. A VERIFIED target goes through the
 * integrity validation of the promotion repository.
 */
export interface SpecQualityChanges {
  markVerified(...ids: string[]): Promise<DatasetQualitySyncResult>;
  markRejected(...ids: string[]): Promise<DatasetQualitySyncResult>;
}

function specQualityChanges(
  dataSource: DataSource,
  promotion: RagExperiencePromotionRepository,
): SpecQualityChanges {
  const change = async (
    ids: string[],
    qualityStatus: RagQualityStatus,
  ): Promise<DatasetQualitySyncResult> => {
    const rows = await dataSource
      .getRepository(RagExperience)
      .find({ where: { id: In(ids) } });
    return promotion.syncImportedDatasetQualities(
      rows.map((row) => ({
        id: row.id,
        qualityStatus,
        datasetSplit: row.datasetSplit,
      })),
    );
  };
  return {
    markVerified: (...ids) => change(ids, RagQualityStatus.VERIFIED),
    markRejected: (...ids) => change(ids, RagQualityStatus.REJECTED),
  };
}

/** The experience repositories over one data source, as the pg specs need them. */
export function ragExperienceRepositories(
  dataSource: DataSource,
  appConfig: AppConfig,
  corpus: RagCorpusRevisionService,
): RagExperienceRepositories {
  const experiences = dataSource.getRepository(RagExperience);
  const promotion = new RagExperiencePromotionRepository(
    dataSource,
    appConfig,
    corpus,
  );
  return {
    schema: new RagSchema(dataSource),
    query: new RagExperienceQueryRepository(
      experiences,
      dataSource.getRepository(MessageUnderstandingRun),
      dataSource,
      appConfig,
    ),
    write: new RagExperienceWriteRepository(experiences, dataSource),
    promotion,
    quality: specQualityChanges(dataSource, promotion),
  };
}
