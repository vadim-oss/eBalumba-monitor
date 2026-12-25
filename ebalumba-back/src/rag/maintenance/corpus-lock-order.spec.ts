import type { DataSource, EntityManager } from 'typeorm';
import type { AppConfig } from '../../common/config/app-config.service';
import {
  MessageClass,
  MessageDecision,
  RagQualityStatus,
} from '../../common/enums';
import { RagExperience } from '../entities/rag-experience.entity';
import type { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import { RagExperiencePromotionRepository } from '../rag-experience.promotion.repository';
import {
  currentHitVersions,
  validIntegrityRepresentation,
} from '../dataset/fixtures/integrity-rows';

/**
 * Every corpus mutation locks experience rows before rag_corpus_state (the
 * revision bump), and locks the rows in ascending id order with one
 * statement, so two mutations never wait on each other in opposite orders.
 */

const IDS = [
  'cccccccc-0000-0000-0000-000000000000',
  'aaaaaaaa-0000-0000-0000-000000000000',
  'bbbbbbbb-0000-0000-0000-000000000000',
];
const SORTED = [...IDS].sort();

function experience(id: string): RagExperience {
  return {
    id,
    ...validIntegrityRepresentation(),
    ...currentHitVersions(),
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    qualityStatus: RagQualityStatus.CANDIDATE,
    retractedAt: null,
    datasetSplit: null,
    messageUnderstandingRunId: `run-${id}`,
  } as unknown as RagExperience;
}

function harness() {
  const events: string[] = [];
  const rows = new Map(IDS.map((id) => [id, experience(id)]));
  const find = jest.fn(
    async (
      _entity: unknown,
      options: { where: { id: { value: string[] } } },
    ) => {
      events.push('lock-experiences');
      return options.where.id.value.flatMap((id) => {
        const row = rows.get(id);
        return row ? [row] : [];
      });
    },
  );
  const manager = {
    find,
    findOne: jest.fn(async () => {
      events.push('lock-run');
      return null;
    }),
    save: jest.fn(async (row: unknown) => {
      events.push('save');
      return row;
    }),
  } as unknown as EntityManager;
  const corpus = {
    currentRevision: jest.fn(async () => 7),
    bump: jest.fn(async () => {
      events.push('bump');
      return 8;
    }),
  };
  const dataSource = {
    transaction: async <T>(work: (m: EntityManager) => Promise<T>) =>
      work(manager),
  } as unknown as DataSource;
  const versions = currentHitVersions();
  const appConfig = {
    ai: {
      embeddingModel: () => versions.embeddingModel,
      embeddingDimensions: () => versions.embeddingDimensions,
    },
  } as unknown as AppConfig;
  const repository = new RagExperiencePromotionRepository(
    dataSource,
    appConfig,
    corpus as unknown as RagCorpusRevisionService,
  );
  return { repository, events, find, manager, corpus };
}

function expectSortedLock(find: jest.Mock): void {
  expect(find).toHaveBeenCalledTimes(1);
  const [entity, options] = find.mock.calls[0] as [
    unknown,
    {
      where: { id: { value: string[] } };
      order: unknown;
      lock: unknown;
    },
  ];
  expect(entity).toBe(RagExperience);
  expect(options.where.id.value).toEqual(SORTED);
  expect(options.order).toEqual({ id: 'ASC' });
  expect(options.lock).toEqual({ mode: 'pessimistic_write' });
}

describe('corpus lock order', () => {
  it('locks the rows of a dataset quality sync in id order, runs after them, the revision last', async () => {
    const { repository, events, find, manager, corpus } = harness();

    await repository.syncImportedDatasetQualities(
      IDS.map((id) => ({
        id,
        qualityStatus: RagQualityStatus.REJECTED,
        datasetSplit: null,
        messageDecision: MessageDecision.ACTIONABLE,
        messageClass: MessageClass.THREAT,
      })),
    );

    expectSortedLock(find);
    expect(events).toEqual([
      'lock-experiences',
      'lock-run',
      'save',
      'lock-run',
      'save',
      'lock-run',
      'save',
      'bump',
    ]);
    const savedOrder = (manager.save as jest.Mock).mock.calls.map(
      ([row]) => (row as RagExperience).id,
    );
    expect(savedOrder).toEqual(SORTED);
    expect(corpus.currentRevision).toHaveBeenCalledWith(manager);
    expect(corpus.bump).toHaveBeenCalledWith('dataset-import-sync', manager);
  });

  it('takes no lock and bumps nothing for an empty sync', async () => {
    const { repository, find, corpus } = harness();

    await repository.syncImportedDatasetQualities([]);

    expect(find).not.toHaveBeenCalled();
    expect(corpus.bump).not.toHaveBeenCalled();
  });
});
