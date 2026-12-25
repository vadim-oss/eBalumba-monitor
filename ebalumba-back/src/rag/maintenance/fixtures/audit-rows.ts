import { MessageClass, MessageDecision } from '../../../common/enums';
import type {
  ExperienceAuditRow,
  RevalidationExpectation,
} from '../corpus-revalidation';
import type { DbIdentity } from '../db-identity';
import { PROCESSING_PIPELINE_VERSION } from '../../../processing/pipeline-version';
import {
  CURRENT_EXPECTED_VERSIONS,
  corruptedIntegrityRepresentation,
  currentHitVersions,
  validIntegrityRepresentation,
} from '../../dataset/fixtures/integrity-rows';

/** Embedding provider the audit fixtures are stored and expected with. */
export const AUDIT_EMBEDDING_PROVIDER = 'local-transformers';

/** What the running code retrieves: current versions and the local provider. */
export const AUDIT_EXPECTED: RevalidationExpectation = {
  ...CURRENT_EXPECTED_VERSIONS,
  embeddingProvider: AUDIT_EMBEDDING_PROVIDER,
};

export const TEST_DB_IDENTITY: DbIdentity = {
  database: 'ebalumba_test',
  databaseOid: '16384',
  schema: 'public',
  serverVersionNum: '160004',
  systemIdentifier: null,
  host: '127.0.0.1',
  port: 5432,
  hostSource: 'server',
};

/** An active VERIFIED, structurally valid, in-scope audit row. */
export function auditRow(
  id: string,
  overrides: Partial<ExperienceAuditRow> = {},
): ExperienceAuditRow {
  return {
    id,
    updatedAt: '2026-09-27 10:00:00.123456+00',
    qualityStatus: 'VERIFIED',
    retractedAt: null,
    ...validIntegrityRepresentation(),
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    versions: currentHitVersions(),
    embeddingProvider: AUDIT_EMBEDDING_PROVIDER,
    processingPath: 'DETERMINISTIC',
    pipelineVersion: PROCESSING_PIPELINE_VERSION,
    runId: `run-${id}`,
    rawMessageId: `raw-${id}`,
    sourceId: 'source-a',
    originalSourceId: 'source-a',
    originalExternalMessageId: `ext-${id}`,
    datasetCreatedAt: null,
    datasetVersion: null,
    sourceDumpHash: null,
    datasetRowId: null,
    datasetSplit: null,
    sourceNamespace: 'tg:channel:1',
    sourceEmojiSignature: null,

    embeddingPresent: true,
    runPresent: true,
    runCurrent: true,
    rawPresent: true,
    rawStatus: 'PROCESSED',
    ...overrides,
  };
}

export const corruptedAuditRow = (
  id: string,
  overrides: Partial<ExperienceAuditRow> = {},
): ExperienceAuditRow =>
  auditRow(id, { ...corruptedIntegrityRepresentation(), ...overrides });
