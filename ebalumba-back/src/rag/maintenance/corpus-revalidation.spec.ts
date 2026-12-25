import {
  ClaimContextRelation,
  ClaimLocationSource,
  MessageDecision,
} from '../../common/enums';
import {
  REVALIDATE_ARTIFACT_FORMAT_VERSION,
  buildRevalidationArtifact,
  buildRevalidationPayload,
  payloadSha256,
  summarizeRevalidation,
  verifyRevalidationArtifact,
  type ExperienceAuditRow,
} from './corpus-revalidation';
import { RAG_INTEGRITY_VALIDATOR_VERSION } from '../rag-experience-integrity';
import {
  INTEGRITY_FIXTURE_REGION,
  currentHitVersions,
  validIntegrityRepresentation,
} from '../dataset/fixtures/integrity-rows';
import {
  AUDIT_EXPECTED,
  TEST_DB_IDENTITY,
  auditRow as row,
  corruptedAuditRow as corrupted,
} from './fixtures/audit-rows';

/** A CONTINUATION whose antecedent placeholder UNRESOLVED_1 is unresolved and never targeted. */
function antecedentOnly(id: string): ExperienceAuditRow {
  const valid = validIntegrityRepresentation();
  const context = {
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.CONTINUATION,
    contextRawMessageId: 'raw-parent',
    replyDepth: 1,
  };
  return row(id, {
    resolvedClaims: [{ ...valid.resolvedClaims[0], ...context }],
    claimSkeleton: [{ ...valid.claimSkeleton[0], ...context }],
    locationPlaceholders: {
      ...valid.locationPlaceholders,
      UNRESOLVED_1: {
        regionId: null,
        unresolved: true,
        provenance: ClaimLocationSource.REPLY,
        occurrences: [
          {
            mentionText: 'x',
            start: 0,
            end: 1,
            provenance: ClaimLocationSource.REPLY,
            rawMessageId: 'raw-parent',
            replyDepth: 1,
          },
        ],
      },
    },
  });
}

function payloadOf(rows: ExperienceAuditRow[]) {
  return buildRevalidationPayload({
    target: TEST_DB_IDENTITY,
    rows,
    corpusRevision: 47,
    expected: AUDIT_EXPECTED,
  });
}

describe('corpus revalidation', () => {
  it('keeps structural integrity and version compatibility independent', () => {
    const payload = payloadOf([
      row('01-valid'),
      corrupted('02-invalid'),
      row('03-version-only', {
        versions: { ...currentHitVersions(), canonicalizerVersion: '3' },
      }),
      corrupted('04-invalid-and-old', {
        versions: { ...currentHitVersions(), schemaVersion: '0' },
      }),
    ]);

    expect(payload.counts).toMatchObject({
      scanned: 4,
      structurallyValid: 2,
      structurallyInvalid: 2,
      versionCompatible: 2,
      versionIncompatible: 2,
      inRetrievalScope: 2,
      outsideRetrievalScope: 2,
      fatalReasons: { TARGET_PLACEHOLDER_MISSING: 2 },
      compatibilityMismatched: { canonicalizerVersion: 1, schemaVersion: 1 },
    });
    // Only structural fatal reasons list a row as invalid; old versions alone never do.
    expect(payload.invalidRows.map((item) => item.id)).toEqual([
      '02-invalid',
      '04-invalid-and-old',
    ]);
    expect(payload.categories.validButVersionIncompatible.ids).toEqual([
      '03-version-only',
    ]);
    expect(payload.categories.invalidOutsideRetrievalScope.ids).toEqual([
      '04-invalid-and-old',
    ]);
  });

  it('treats a row embedded by another provider as outside retrieval scope', () => {
    const payload = payloadOf([
      row('01-local'),
      row('02-openai', { embeddingProvider: 'openai' }),
      row('03-unknown', { embeddingProvider: null }),
    ]);

    expect(payload.expected.embeddingProvider).toBe('local-transformers');
    expect(payload.counts).toMatchObject({
      versionCompatible: 1,
      versionIncompatible: 2,
      inRetrievalScope: 1,
      compatibilityMismatched: { embeddingProvider: 1 },
      compatibilityMissing: { embeddingProvider: 1 },
    });
    expect(payload.rows[1]?.compatibility.mismatched).toEqual([
      'embeddingProvider',
    ]);
    // A provider mismatch is a compatibility finding, never a structural one.
    expect(payload.invalidRows).toEqual([]);
    expect(payload.categories.validButVersionIncompatible.ids).toEqual([
      '02-openai',
      '03-unknown',
    ]);
  });

  it('lists a multi-reason row once and counts each of its reasons', () => {
    const bad = corrupted('multi', {
      messageDecision: MessageDecision.UNRESOLVED,
    });

    const payload = payloadOf([bad]);

    expect(payload.invalidRows).toEqual([
      expect.objectContaining({
        id: 'multi',
        fatalReasons: [
          'TARGET_PLACEHOLDER_MISSING',
          'UNRESOLVED_NOT_REVIEWABLE',
        ],
      }),
    ]);
    expect(payload.counts.fatalReasons).toEqual({
      TARGET_PLACEHOLDER_MISSING: 1,
      UNRESOLVED_NOT_REVIEWABLE: 1,
    });
    expect(payload.categories.multiReason.ids).toEqual(['multi']);
  });

  it('reports an antecedent-only unresolved placeholder without listing the row as invalid', () => {
    const payload = payloadOf([antecedentOnly('ante')]);

    expect(payload.categories.antecedentOnlyUnresolved.ids).toEqual(['ante']);
    expect(payload.invalidRows).toEqual([]);
    expect(payload.rows[0]?.structural.warnings).not.toContain(
      'UNUSED_UNRESOLVED_PLACEHOLDER',
    );
  });

  it.each([
    ['missing run', { runPresent: false, runCurrent: false }],
    ['superseded run', { runCurrent: false }],
    ['missing raw', { rawPresent: false, rawStatus: null }],
    ['skipped raw', { rawStatus: 'SKIPPED' }],
    ['golden', { datasetSplit: 'GOLDEN_HOLDOUT' }],
    ['no embedding', { embeddingPresent: false }],
  ])('puts a row with %s outside the retrieval scope', (_, overrides) => {
    const payload = payloadOf([row('r', overrides)]);

    expect(payload.rows[0]?.scope.inRetrievalScope).toBe(false);
    expect(payload.invalidRows).toEqual([]);
  });

  it('evaluates identity collapse among in-scope rows with the retrieval rule', () => {
    const post = {
      originalSourceId: 'source-p',
      originalExternalMessageId: '7',
    };
    const payload = payloadOf([
      row('01-old', { ...post, updatedAt: '2026-09-27 10:00:00.000001+00' }),
      row('02-new', { ...post, updatedAt: '2026-09-27 10:00:00.000002+00' }),
      row('03-superseded', {
        ...post,
        updatedAt: '2026-09-27 10:00:00.000003+00',
        runCurrent: false,
      }),
      row('04-other'),
    ]);

    expect(payload.identityCollapse).toEqual({
      status: 'evaluated',
      retained: 2,
      collapsed: [{ id: '01-old', retainedId: '02-new' }],
    });
    expect(payload.counts.inRetrievalScope).toBe(3);
  });

  it('records the target identity, the integrity policy version and the invalid rows', () => {
    const artifact = buildRevalidationArtifact(
      payloadOf([corrupted('a')]),
      'now',
    );

    expect(artifact.formatVersion).toBe(REVALIDATE_ARTIFACT_FORMAT_VERSION);
    expect(artifact.formatVersion).toBe(4);
    expect(artifact.payload.target).toEqual(TEST_DB_IDENTITY);
    expect(artifact.payload.codeVersions.integrityValidatorVersion).toBe(
      RAG_INTEGRITY_VALIDATOR_VERSION,
    );
    expect(artifact.payload.invalidRows).toEqual([
      { id: 'a', fatalReasons: ['TARGET_PLACEHOLDER_MISSING'] },
    ]);
  });

  it('refuses an artifact without a complete target or policy version', () => {
    const withPayload = (payload: Record<string, unknown>) => {
      const artifact = buildRevalidationArtifact(payloadOf([row('b')]), 'now');
      const next = {
        ...artifact.payload,
        ...payload,
      };
      return { ...artifact, payload: next, payloadSha256: payloadSha256(next) };
    };
    const base = buildRevalidationArtifact(
      payloadOf([row('b')]),
      'now',
    ).payload;

    expect(
      verifyRevalidationArtifact(
        withPayload({ target: { ...TEST_DB_IDENTITY, databaseOid: '' } }),
      ),
    ).toContain('missing or incomplete target database identity');
    expect(
      verifyRevalidationArtifact(
        withPayload({
          codeVersions: {
            ...base.codeVersions,
            integrityValidatorVersion: undefined,
          },
        }),
      ),
    ).toContain('missing integrityValidatorVersion');
  });

  it('hashes the payload independently of generatedAt and row order', () => {
    const rows = [row('b'), corrupted('a')];
    const first = buildRevalidationArtifact(
      payloadOf(rows),
      '2026-09-28T00:00:00.000Z',
    );
    const second = buildRevalidationArtifact(
      payloadOf([...rows].reverse()),
      '2026-09-28T09:99:99.000Z',
    );

    expect(second.payloadSha256).toBe(first.payloadSha256);
    expect(
      payloadSha256(payloadOf([row('b'), corrupted('a'), row('c')])),
    ).not.toBe(first.payloadSha256);
    expect(verifyRevalidationArtifact(first)).toEqual([]);
  });

  it('rejects a tampered or inconsistent artifact', () => {
    const artifact = buildRevalidationArtifact(
      payloadOf([corrupted('a'), row('b')]),
      'now',
    );

    expect(
      verifyRevalidationArtifact({
        ...artifact,
        payload: { ...artifact.payload, invalidRows: [] },
      }),
    ).toEqual(
      expect.arrayContaining([
        'payloadSha256 does not match the payload',
        'invalidRows differs from the structurally invalid rows',
      ]),
    );
    expect(
      verifyRevalidationArtifact({ ...artifact, format: 'other' }),
    ).toContain('unexpected format');
    expect(verifyRevalidationArtifact(null)).toEqual([
      'artifact is not an object',
    ]);
  });

  it('bounds the summary while the artifact keeps every row and invalid id', () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      corrupted(`bad-${String(index).padStart(2, '0')}`),
    );
    const artifact = buildRevalidationArtifact(payloadOf(rows), 'now');

    const summary = summarizeRevalidation(artifact, '/tmp/a.json', 5);

    expect(artifact.payload.rows).toHaveLength(30);
    expect(artifact.payload.invalidRows).toHaveLength(30);
    expect(summary.invalidRows).toMatchObject({
      count: 30,
      truncated: true,
    });
    expect(summary.invalidRows.first).toHaveLength(5);
  });

  it('keeps message text and region ids out of the artifact', () => {
    const artifact = buildRevalidationArtifact(
      payloadOf([corrupted('a'), row('b')]),
      'now',
    );
    const serialized = JSON.stringify(artifact);

    expect(serialized).not.toContain(INTEGRITY_FIXTURE_REGION);
    expect(serialized).not.toContain('evidenceText');
    expect(serialized).not.toContain('"e"');
  });
});
