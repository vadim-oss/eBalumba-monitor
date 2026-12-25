import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { DataSource } from 'typeorm';
import type { AppConfig } from '../../common/config/app-config.service';
import { RagDatasetQuality, RagQualityStatus } from '../../common/enums';
import {
  labeledDatasetRows,
  readLabeledDatasetManifest,
  type LabeledDatasetRow,
} from '../dataset/labeled-dataset';
import type { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import type { RagLocalResolutionService } from '../rag-local-resolution.service';
import {
  RAG_DATASET_SPLIT_CORPUS,
  RAG_DATASET_SPLIT_GOLDEN,
} from '../rag.constants';
import {
  CorpusDatasetExporter,
  LIVE_CORPUS_EXPORT_VERSION,
} from './corpus-dataset-export';

const LAKESHIRE_HARBOUR = '7d1f2a3b-0000-4000-8000-000000000001';
const LAKESHIRE = '7d1f2a3b-0000-4000-8000-000000000002';

function hailClaim(): Record<string, unknown> {
  return {
    index: 0,
    kind: 'THREAT',
    action: 'START',
    threatType: 'STORM_HAIL',
    locationMention: {
      text: 'Lakeshire Harbour',
      start: 10,
      end: 27,
      role: 'TARGET',
    },
    location: {
      countryId: null,
      stateId: LAKESHIRE,
      communityId: LAKESHIRE_HARBOUR,
      settlementId: null,
    },
    evidenceText: 'Hail over Lakeshire Harbour',
    locationConfidence: 1,
    threatConfidence: 1,
    relationConfidence: 1,
    totalConfidence: 1,
    reasoningSummary: 'Hail reported over Lakeshire Harbour.',
  };
}

function sqlRow(input: {
  rowId: string;
  split: string;
  quality: RagQualityStatus;
}): Record<string, unknown> {
  return {
    experience: {
      dataset_row_id: input.rowId,
      cluster_id: `cluster-${input.rowId}`,
      dataset_split: input.split,
      quality_status: input.quality,
      original_source_id: 'lakeshire-weather-desk',
      original_external_message_id: `msg-${input.rowId}`,
      normalized_text: 'hail over lakeshire harbour',
      context_representation: 'hail over COMMUNITY_1_1',
      context_representation_version: 1,
      canonicalizer_version: 1,
      location_placeholders: {
        COMMUNITY_1_1: { regionId: LAKESHIRE_HARBOUR, regionType: 'COMMUNITY' },
      },
      claim_skeleton: [
        { threatType: 'STORM_HAIL', locationPlaceholder: 'COMMUNITY_1_1' },
      ],
      message_decision: 'ACTIONABLE',
      message_class: 'THREAT',
      source_namespace: 'telegram',
      source_emoji_tokens: null,
      source_emoji_signature: null,
      embedding_provider: 'local',
      embedding_model: 'e5-small',
      embedding_dimensions: 3,
      embedding_version: 1,
      dataset_created_at: '2026-10-01T08:00:00.000Z',
      updated_at: '2026-10-01T08:00:00.000Z',
    },
    embedding: '[0.1,0.2,0.3]',
    current: {
      text: 'Hail over Lakeshire Harbour',
      family: 'hail',
      familyRole: 'BASE',
      defaultRegionId: LAKESHIRE,
    },
    extraction: {
      locationMentions: [
        { text: 'Lakeshire Harbour', regionId: LAKESHIRE_HARBOUR },
      ],
    },
    reply: { items: [] },
    claims: [hailClaim()],
  };
}

function setup(rows: Record<string, unknown>[]) {
  const query = jest
    .fn<Promise<unknown[]>, [string, unknown[]]>()
    .mockResolvedValue(rows);
  const dataSource = { options: {}, query } as unknown as DataSource;
  const local = {
    queryFromSnapshots: jest.fn().mockReturnValue({
      allowlist: {
        currentRegionIds: new Set([LAKESHIRE_HARBOUR]),
        replyItems: [],
        defaultRegionId: LAKESHIRE,
      },
    }),
  };
  const corpus = { currentRevision: jest.fn().mockResolvedValue(7) };
  const appConfig = {
    ai: {
      embeddingProviderName: () => 'local',
      embeddingModel: () => 'e5-small',
      embeddingDimensions: () => 3,
    },
  };
  const exporter = new CorpusDatasetExporter(
    dataSource,
    local as unknown as RagLocalResolutionService,
    corpus as unknown as RagCorpusRevisionService,
    appConfig as unknown as AppConfig,
  );
  return { exporter, query, local };
}

async function readRows(dir: string): Promise<LabeledDatasetRow[]> {
  const rows: LabeledDatasetRow[] = [];
  for await (const row of labeledDatasetRows(dir)) {
    rows.push(row);
  }
  return rows;
}

describe('CorpusDatasetExporter', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'corpus-export-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes verified and golden rows as a reviewed labeled dataset', async () => {
    const { exporter, query } = setup([
      sqlRow({
        rowId: 'row-1',
        split: RAG_DATASET_SPLIT_CORPUS,
        quality: RagQualityStatus.VERIFIED,
      }),
      sqlRow({
        rowId: 'row-2',
        split: RAG_DATASET_SPLIT_GOLDEN,
        quality: RagQualityStatus.CANDIDATE,
      }),
    ]);

    const result = await exporter.exportTo(dir);

    expect(result).toEqual({ rows: 2, golden: 1 });
    expect(query.mock.calls[0][1]).toEqual([
      'local',
      'e5-small',
      RagQualityStatus.VERIFIED,
      RAG_DATASET_SPLIT_GOLDEN,
    ]);
    const manifest = await readLabeledDatasetManifest(dir);
    expect(manifest).toMatchObject({
      datasetVersion: LIVE_CORPUS_EXPORT_VERSION,
      sourceDumpHash: 'corpus-revision-7',
      corpusRevision: 7,
      embeddingProvider: 'local',
      embeddingModel: 'e5-small',
      embeddingDimensions: 3,
      reviewed: true,
    });
    const rows = await readRows(dir);
    expect(rows.map((row) => [row.id, row.split, row.quality])).toEqual([
      ['row-1', RAG_DATASET_SPLIT_CORPUS, RagDatasetQuality.VERIFIED],
      ['row-2', RAG_DATASET_SPLIT_GOLDEN, RagDatasetQuality.GOLDEN_HOLDOUT],
    ]);
  });

  it('keeps the stored vector and maps snapshots into the offline row shape', async () => {
    const { exporter, local } = setup([
      sqlRow({
        rowId: 'row-1',
        split: RAG_DATASET_SPLIT_CORPUS,
        quality: RagQualityStatus.VERIFIED,
      }),
    ]);

    await exporter.exportTo(dir);

    const [row] = await readRows(dir);
    expect(row).toMatchObject({
      text: 'Hail over Lakeshire Harbour',
      embedding: [0.1, 0.2, 0.3],
      locationMentions: [
        {
          text: 'Lakeshire Harbour',
          regionId: LAKESHIRE_HARBOUR,
          resolvedRegionId: LAKESHIRE_HARBOUR,
        },
      ],
      locationAllowlists: {
        currentRegionIds: [LAKESHIRE_HARBOUR],
        replyItems: [],
        defaultRegionId: LAKESHIRE,
      },
      defaultRegionId: LAKESHIRE,
      sourceEmojiTokens: [],
      sourceEmojiSignature: '',
      decisionConfidence: 1,
    });
    expect(local.queryFromSnapshots).toHaveBeenCalledWith({
      currentMessageSnapshot: expect.objectContaining({
        family: 'hail',
      }) as unknown,
      extractionSnapshot: expect.objectContaining({
        locationMentions: expect.any(Array) as unknown,
      }) as unknown,
      replyContextSnapshot: { items: [] },
    });
  });

  it('writes an empty dataset when no row qualifies', async () => {
    const { exporter } = setup([]);

    await expect(exporter.exportTo(dir)).resolves.toEqual({
      rows: 0,
      golden: 0,
    });
    expect(await readRows(dir)).toEqual([]);
  });
});
