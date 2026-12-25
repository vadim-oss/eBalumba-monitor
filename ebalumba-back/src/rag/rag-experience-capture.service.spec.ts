import { Logger } from '@nestjs/common';
import { UnderstandingRunStatus, ProcessingPath } from '../common/enums';
import { RagExperienceCaptureService } from './rag-experience-capture.service';
import { EmbeddingUnavailableError } from '../ai/embeddings/embedding-vector';
import type { AppConfig } from '../common/config/app-config.service';
import type { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from './rag.constants';
import { ClaimLocationSource } from '../common/enums';
import {
  inStateGeo,
  regionGeoRecord,
} from './dataset/fixtures/placeholder-geo';
import type { RagExperienceInsert } from './rag-experience.write.repository';
import { PROCESSING_PIPELINE_VERSION } from '../processing/pipeline-version';

function firstInsert(save: {
  mock: { calls: Array<[RagExperienceInsert]> };
}): RagExperienceInsert {
  const insert = save.mock.calls[0]?.[0];
  if (!insert) {
    throw new Error('Expected saveCandidateFromUnderstandingRun to be called');
  }
  return insert;
}

/** Snapshot geo of Port Aldin (persisted `regionGeo`). */
const PORT_ALDIN_REGION_GEO = regionGeoRecord(
  'community-port-aldin',
  inStateGeo('state-southport'),
);

describe('RagExperienceCaptureService', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not log capture_skipped when RAG is disabled', async () => {
    const findOne = jest.fn();
    const service = new RagExperienceCaptureService(
      { findOne } as never,
      { findByUnderstandingRunId: async () => null } as never,
      {} as never,
      {
        name: 'stub',
        embedDocument: jest.fn(),
        embedDocumentBatch: async () => [],
        embedQuery: jest.fn(),
      },
      { rag: { captureEnabled: () => false } } as AppConfig,
      new RagTextCanonicalizer(),
      { findOne: async () => null } as never,
    );
    const result = await service.saveCandidateFromUnderstandingRun('run-1');
    expect(result).toEqual({ status: 'skipped', reason: 'disabled' });
    expect(findOne).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('embeds canonicalText via embedDocument, not raw locations', async () => {
    const embedDocument = jest.fn(async (text: string) => {
      expect(text).toBe(
        JSON.stringify({
          current: 'storm cell over COMMUNITY_1_1',
          replies: [],
        }),
      );
      return [1, 0];
    });
    const save = jest.fn(async (_insert: RagExperienceInsert) => ({
      id: 'exp-1',
      created: true,
    }));
    const text = 'storm cell over port aldin';
    const start = text.indexOf('port aldin');
    const service = new RagExperienceCaptureService(
      {
        findOne: async () =>
          ({
            id: 'run-1',
            status: UnderstandingRunStatus.COMPLETED,
            supersededAt: null,
            rawMessageId: 'raw-1',
            processingPath: ProcessingPath.DETERMINISTIC,
            pipelineVersion: PROCESSING_PIPELINE_VERSION,
            currentMessageSnapshot: {
              normalizedText: text,
              sourceId: 'src-1',
            },
            extractionSnapshot: {
              locationMentions: [
                {
                  text: 'port aldin',
                  start,
                  end: start + 'port aldin'.length,
                  regionId: 'community-port-aldin',
                  regionGeo: PORT_ALDIN_REGION_GEO,
                },
              ],
            },
            resolvedClaims: [],
            replyContextSnapshot: null,
          }) as MessageUnderstandingRun,
      } as never,
      { findByUnderstandingRunId: async () => null } as never,
      { saveCandidateFromUnderstandingRun: save } as never,
      {
        name: 'stub',
        embedDocument,
        embedDocumentBatch: async () => [],
        embedQuery: jest.fn(),
      },
      {
        rag: { captureEnabled: () => true },
        ai: {
          embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
        },
      } as AppConfig,
      new RagTextCanonicalizer(),
      { findOne: async () => null } as never,
    );
    await service.saveCandidateFromUnderstandingRun('run-1');
    expect(embedDocument).toHaveBeenCalledWith(
      JSON.stringify({ current: 'storm cell over COMMUNITY_1_1', replies: [] }),
    );
    expect(firstInsert(save).canonicalText).toBe(
      'storm cell over COMMUNITY_1_1',
    );
    expect(firstInsert(save).contextRepresentation).toBe(
      JSON.stringify({ current: 'storm cell over COMMUNITY_1_1', replies: [] }),
    );
    expect(firstInsert(save).normalizedText).toBe(text);
  });

  it('does not add unused current placeholders from reply-derived claims', async () => {
    const embedDocument = jest.fn(async (text: string) => {
      const envelope = JSON.parse(text) as {
        current: string;
        replies: Array<{ depth: number; text: string }>;
      };
      expect(envelope.replies).toEqual([
        { depth: 1, text: 'storm cell over COMMUNITY_1_1' },
      ]);
      return [1, 0];
    });
    const save = jest.fn(async (_insert: RagExperienceInsert) => ({
      id: 'exp-1',
      created: true,
    }));
    const service = new RagExperienceCaptureService(
      {
        findOne: async () =>
          ({
            id: 'run-1',
            status: UnderstandingRunStatus.COMPLETED,
            supersededAt: null,
            rawMessageId: 'raw-1',
            processingPath: ProcessingPath.DETERMINISTIC,
            pipelineVersion: PROCESSING_PIPELINE_VERSION,
            currentMessageSnapshot: {
              normalizedText: 'another one same way',
              sourceId: 'src-1',
            },
            extractionSnapshot: { locationMentions: [] },
            resolvedClaims: [
              {
                index: 0,
                location: {
                  countryId: null,
                  stateId: null,
                  communityId: 'community-port-aldin',
                  settlementId: null,
                },
              },
            ],
            replyContextSnapshot: {
              items: [
                {
                  rawMessageId: 'raw-parent',
                  depth: 1,
                  text: 'storm cell over port aldin',
                  locationCandidates: [
                    {
                      text: 'port aldin',
                      regionIds: ['community-port-aldin'],
                      regionGeo: PORT_ALDIN_REGION_GEO,
                    },
                  ],
                },
              ],
            },
          }) as MessageUnderstandingRun,
      } as never,
      { findByUnderstandingRunId: async () => null } as never,
      { saveCandidateFromUnderstandingRun: save } as never,
      {
        name: 'stub',
        embedDocument,
        embedDocumentBatch: async () => [],
        embedQuery: jest.fn(),
      },
      {
        rag: { captureEnabled: () => true },
        ai: {
          embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
        },
      } as AppConfig,
      new RagTextCanonicalizer(),
      { findOne: async () => null } as never,
    );
    await service.saveCandidateFromUnderstandingRun('run-1');
    const saved = firstInsert(save);
    expect(saved.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: 'community-port-aldin',
      provenance: ClaimLocationSource.REPLY,
      replyRawMessageId: 'raw-parent',
      replyDepth: 1,
    });
    expect(saved.claimSkeleton[0]?.locationPlaceholder).toBe('COMMUNITY_1_1');
    expect(JSON.parse(saved.contextRepresentation)).toEqual({
      current: 'another one same way',
      replies: [{ depth: 1, text: 'storm cell over COMMUNITY_1_1' }],
    });
    expect(saved.canonicalText).toBe('another one same way');
  });

  it('skips capture when embeddings are unavailable', async () => {
    const save = jest.fn();
    const service = new RagExperienceCaptureService(
      {
        findOne: async () =>
          ({
            id: 'run-1',
            status: UnderstandingRunStatus.COMPLETED,
            supersededAt: null,
            rawMessageId: 'raw-1',
            processingPath: ProcessingPath.DETERMINISTIC,
            pipelineVersion: PROCESSING_PIPELINE_VERSION,
            currentMessageSnapshot: {
              normalizedText: 'storm cell over port aldin',
              sourceId: 'src-1',
            },
            extractionSnapshot: { locationMentions: [] },
            resolvedClaims: [],
            replyContextSnapshot: null,
          }) as MessageUnderstandingRun,
      } as never,
      { findByUnderstandingRunId: async () => null } as never,
      { saveCandidateFromUnderstandingRun: save } as never,
      {
        name: 'down',
        embedDocument: async () => {
          throw new EmbeddingUnavailableError('down');
        },
        embedDocumentBatch: async () => [],
        embedQuery: async () => {
          throw new EmbeddingUnavailableError('down');
        },
      },
      { rag: { captureEnabled: () => true } } as AppConfig,
      new RagTextCanonicalizer(),
      { findOne: async () => null } as never,
    );
    await service.saveCandidateFromUnderstandingRun('run-1');
    expect(save).not.toHaveBeenCalled();
  });

  it('skips a run without a pipeline version instead of inventing one', async () => {
    const save = jest.fn();
    const embedDocument = jest.fn();
    const service = new RagExperienceCaptureService(
      {
        findOne: async () =>
          ({
            id: 'run-1',
            status: UnderstandingRunStatus.COMPLETED,
            supersededAt: null,
            rawMessageId: 'raw-1',
            processingPath: ProcessingPath.DETERMINISTIC,
            pipelineVersion: '',
            currentMessageSnapshot: {
              normalizedText: 'storm cell over port aldin',
              sourceId: 'src-1',
            },
            extractionSnapshot: { locationMentions: [] },
            resolvedClaims: [],
            replyContextSnapshot: null,
          }) as MessageUnderstandingRun,
      } as never,
      { findByUnderstandingRunId: async () => null } as never,
      { saveCandidateFromUnderstandingRun: save } as never,
      {
        name: 'stub',
        embedDocument,
        embedDocumentBatch: async () => [],
        embedQuery: jest.fn(),
      },
      { rag: { captureEnabled: () => true } } as AppConfig,
      new RagTextCanonicalizer(),
      { findOne: async () => null } as never,
    );
    const result = await service.saveCandidateFromUnderstandingRun('run-1');
    expect(result).toEqual({
      status: 'skipped',
      reason: 'missing_pipeline_version',
    });
    expect(embedDocument).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('"reason":"missing_pipeline_version"'),
    );
  });
});

describe('RagExperienceCaptureService integrity diagnostics', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const text = 'wildfire near port aldin';
  const start = text.indexOf('port aldin');

  /** The claim targets Arcadia City, which no mention resolved: no placeholder binds it. */
  function serviceSaving(created: boolean) {
    const save = jest.fn(async (_insert: RagExperienceInsert) => ({
      id: 'exp-1',
      created,
    }));
    const service = new RagExperienceCaptureService(
      {
        findOne: async () =>
          ({
            id: 'run-1',
            status: UnderstandingRunStatus.COMPLETED,
            supersededAt: null,
            rawMessageId: 'raw-1',
            processingPath: ProcessingPath.DETERMINISTIC,
            pipelineVersion: PROCESSING_PIPELINE_VERSION,
            currentMessageSnapshot: { normalizedText: text, sourceId: 'src-1' },
            extractionSnapshot: {
              locationMentions: [
                {
                  text: 'port aldin',
                  start,
                  end: start + 'port aldin'.length,
                  regionId: 'community-port-aldin',
                  regionGeo: PORT_ALDIN_REGION_GEO,
                },
              ],
            },
            resolvedClaims: [
              {
                index: 0,
                kind: 'THREAT',
                action: 'START',
                threatType: 'WILDFIRE',
                locationMention: {
                  text: null,
                  start: null,
                  end: null,
                  role: 'TARGET',
                },
                location: {
                  countryId: null,
                  stateId: null,
                  communityId: 'community-arcadia-city',
                  settlementId: null,
                },
                evidenceText: 'e',
                locationConfidence: 0.9,
                threatConfidence: 0.9,
                relationConfidence: 0.9,
                totalConfidence: 0.8,
                reasoningSummary: 's',
                movementDirection: null,
                locationSource: 'CURRENT',
                contextRelation: 'NONE',
                mentionedModels: [],
              },
            ],
            replyContextSnapshot: null,
          }) as unknown as MessageUnderstandingRun,
      } as never,
      { findByUnderstandingRunId: async () => null } as never,
      { saveCandidateFromUnderstandingRun: save } as never,
      {
        name: 'stub',
        embedDocument: async () => [1, 0],
        embedDocumentBatch: async () => [],
        embedQuery: jest.fn(),
      },
      {
        rag: { captureEnabled: () => true },
        ai: {
          embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
        },
      } as AppConfig,
      new RagTextCanonicalizer(),
      { findOne: async () => null } as never,
    );
    return { service, save };
  }

  function capturedLog(): Record<string, unknown> {
    const line = (Logger.prototype.debug as jest.Mock).mock.calls
      .map(
        (call: unknown[]) =>
          JSON.parse(String(call[0])) as Record<string, unknown>,
      )
      .find((entry) => entry.event === 'rag_experience_captured');
    if (!line) {
      throw new Error('rag_experience_captured was not logged');
    }
    return line;
  }

  it('still saves a structurally invalid CANDIDATE and logs its integrity codes', async () => {
    const { service, save } = serviceSaving(true);

    const result = await service.saveCandidateFromUnderstandingRun('run-1');

    expect(result).toMatchObject({ status: 'saved', created: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).not.toHaveProperty('qualityStatus');
    expect(capturedLog().integrity).toEqual({
      valid: false,
      fatalReasons: ['TARGET_PLACEHOLDER_MISSING'],
      warnings: ['MISSING_MESSAGE_DECISION', 'UNUSED_PLACEHOLDER'],
      diagnosticsTotal: 3,
    });
    expect(JSON.stringify(capturedLog())).not.toContain(text);
  });

  it('does not report the new payload as the integrity of an existing row', async () => {
    const { service } = serviceSaving(false);

    await service.saveCandidateFromUnderstandingRun('run-1');

    expect(capturedLog()).toMatchObject({ created: false, integrity: null });
  });
});
