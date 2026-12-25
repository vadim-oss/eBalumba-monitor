import {
  ClaimContextRelation,
  MessageClass,
  MessageDecision,
  ThreatAction,
} from '../common/enums';
import type { RagExperience } from './entities/rag-experience.entity';
import type { RagIntegrityMode } from './rag-experience-integrity';
import {
  currentRagCompatibility,
  RAG_CONTEXT_REPRESENTATION_VERSION,
} from './rag.constants';
import {
  collectIntegrityReport,
  integrityInputOfExperience,
  RAG_INTEGRITY_MAX_REPORTED_ROWS,
  RagIntegrityViolationError,
  RagRetractedPromotionError,
} from './verified-promotion-policy';
import {
  corruptedIntegrityRepresentation,
  validIntegrityRepresentation,
  warningIntegrityRepresentation,
} from './dataset/fixtures/integrity-rows';
import { DatasetImportIntegrityError } from './testing/dataset-import';

const SECRET_TEXT = 'Confidential message text';
const EXPECTED = currentRagCompatibility({
  embeddingModel: 'model-a',
  embeddingDimensions: 384,
});
const PROMOTION: RagIntegrityMode = {
  mode: 'COMPATIBILITY_REQUIRED',
  expectedVersions: EXPECTED,
};

function experience(
  id: string,
  overrides: Partial<RagExperience> = {},
): RagExperience {
  return {
    id,
    ...validIntegrityRepresentation(),
    normalizedText: SECRET_TEXT,
    canonicalText: SECRET_TEXT,
    contextRepresentation: SECRET_TEXT,
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    embeddingModel: EXPECTED.embeddingModel,
    embeddingDimensions: EXPECTED.embeddingDimensions,
    embeddingVersion: EXPECTED.embeddingVersion,
    canonicalizerVersion: EXPECTED.canonicalizerVersion,
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
    skeletonVersion: EXPECTED.skeletonVersion,
    schemaVersion: EXPECTED.schemaVersion,
    ...overrides,
  } as unknown as RagExperience;
}

function check(rows: RagExperience[]) {
  return collectIntegrityReport(
    rows.map((row) => ({ id: row.id, input: integrityInputOfExperience(row) })),
    PROMOTION,
  );
}

describe('verified promotion policy', () => {
  it('accepts a valid experience', () => {
    expect(check([experience('ok')])).toEqual({
      checked: 1,
      rejected: [],
      fatalCounts: {},
      warningCounts: {},
    });
  });

  it('accepts a warning-only experience and keeps the warning counts', () => {
    const report = check([
      experience('warn', warningIntegrityRepresentation()),
    ]);

    expect(report.rejected).toEqual([]);
    expect(report.warningCounts).toEqual({ UNUSED_UNRESOLVED_PLACEHOLDER: 1 });
  });

  const valid = validIntegrityRepresentation();
  it.each([
    [
      'structure',
      corruptedIntegrityRepresentation(),
      'TARGET_PLACEHOLDER_MISSING',
    ],
    [
      'placeholder',
      {
        locationPlaceholders: {
          COMMUNITY_1_1: {
            ...valid.locationPlaceholders.COMMUNITY_1_1,
            unresolved: true,
          },
        },
      },
      'PLACEHOLDER_UNRESOLVED',
    ],
    [
      'skeleton',
      {
        claimSkeleton: [
          { ...valid.claimSkeleton[0], action: ThreatAction.END },
        ],
      },
      'SKELETON_CLAIM_MISMATCH',
    ],
    [
      'context',
      {
        claimSkeleton: [
          {
            ...valid.claimSkeleton[0],
            contextRelation: ClaimContextRelation.CONTINUATION,
          },
        ],
        resolvedClaims: [
          {
            ...valid.resolvedClaims[0],
            contextRelation: ClaimContextRelation.CONTINUATION,
          },
        ],
      },
      'REPLY_ANTECEDENT_UNBOUND',
    ],
    [
      'message level',
      {
        messageDecision: MessageDecision.NON_ACTIONABLE,
        messageClass: MessageClass.WEATHER,
      },
      'INVALID_NEGATIVE_LABEL',
    ],
    ['missing versions', { skeletonVersion: null }, 'MISSING_VERSION_METADATA'],
    [
      'incompatible versions',
      { canonicalizerVersion: '1' },
      'INCOMPATIBLE_VERSIONS',
    ],
  ])('refuses a %s violation', (_, overrides, code) => {
    const report = check([experience('bad', overrides as never)]);

    expect(report.rejected).toHaveLength(1);
    expect(report.rejected[0]?.id).toBe('bad');
    expect(report.rejected[0]?.fatalReasons).toContain(code);
    expect(report.fatalCounts[code as never]).toBe(1);
  });

  it('bounds the rows listed in the error but counts all of them', () => {
    const total = RAG_INTEGRITY_MAX_REPORTED_ROWS + 3;
    const rows = Array.from({ length: total }, (_, index) =>
      experience(`bad-${index}`, corruptedIntegrityRepresentation()),
    );

    const error = new RagIntegrityViolationError(
      'dataset-import-sync',
      check(rows),
    );

    expect(error.code).toBe('RAG_INTEGRITY_VIOLATION');
    expect(error.rejected).toHaveLength(RAG_INTEGRITY_MAX_REPORTED_ROWS);
    expect(error.totalRejected).toBe(total);
    expect(error.fatalCounts).toEqual({ TARGET_PLACEHOLDER_MISSING: total });
  });

  it('never carries message text in the error', () => {
    const error = new RagIntegrityViolationError(
      'dataset-import-sync',
      check([experience('bad', corruptedIntegrityRepresentation())]),
    );

    const serialized = `${error.message} ${JSON.stringify(error)}`;
    expect(serialized).not.toContain(SECRET_TEXT);
    expect(serialized).not.toContain('community-integrity');
  });

  it('reports rows an import created before its sync was refused', () => {
    const refused = new RagIntegrityViolationError(
      'dataset-import-sync',
      check([experience('bad', corruptedIntegrityRepresentation())]),
    );
    expect(refused.message).toMatch(/Nothing was written\.$/);
    const error = new DatasetImportIntegrityError(refused.operation, refused, {
      sideEffects: { createdCandidates: 4 },
    });

    expect(error.extra.sideEffects).toEqual({ createdCandidates: 4 });
    expect(error.message).toContain(
      '4 row(s) created by this run stay CANDIDATE',
    );
    expect(error.message).not.toContain('Nothing was written');
    expect(error.totalRejected).toBe(1);
  });

  it('reports retracted rows with their own stable code, bounded', () => {
    const ids = Array.from(
      { length: RAG_INTEGRITY_MAX_REPORTED_ROWS + 2 },
      (_, index) => `retracted-${index}`,
    );

    const error = new RagRetractedPromotionError('dataset-import-sync', ids);

    expect(error.code).toBe('RETRACTED_NOT_REPROMOTED');
    expect(error.totalRetracted).toBe(ids.length);
    expect(error.experienceIds).toHaveLength(RAG_INTEGRITY_MAX_REPORTED_ROWS);
    expect(error).not.toBeInstanceOf(RagIntegrityViolationError);
  });

  it('keeps the full rejected count when side effects are attached to a bounded error', () => {
    const total = RAG_INTEGRITY_MAX_REPORTED_ROWS + 7;
    const rows = Array.from({ length: total }, (_, index) =>
      experience(`bad-${index}`, corruptedIntegrityRepresentation()),
    );

    const error = new DatasetImportIntegrityError(
      'dataset-import-sync',
      new RagIntegrityViolationError('dataset-import-sync', check(rows)),
      { sideEffects: { createdCandidates: 0 } },
    );

    expect(error.totalRejected).toBe(total);
    expect(error.rejected).toHaveLength(RAG_INTEGRITY_MAX_REPORTED_ROWS);
    expect(error.message).toContain(`refused: ${total} row(s)`);
  });
});
