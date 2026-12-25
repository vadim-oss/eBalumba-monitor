import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
  LocationPlaceholderMeta,
} from './claim-skeleton';
import {
  RAG_INTEGRITY_MAX_DIAGNOSTICS,
  validateRagExperienceIntegrity,
  type RagExperienceIntegrityInput,
  type RagIntegrityMode,
} from './rag-experience-integrity';
import {
  currentRagCompatibility,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_VERSION_METADATA_FIELDS,
  type RagVersionMetadata,
} from './rag.constants';
import { communityPlaceholderMeta } from './dataset/fixtures/integrity-rows';

const R1 = 'community-r1';
const R2 = 'community-r2';
const R3 = 'community-r3';
const CURRENT_RAW = 'raw-current';
const PARENT_RAW = 'raw-parent';

const STRUCTURAL: RagIntegrityMode = { mode: 'STRUCTURAL_ONLY' };
const EXPECTED_VERSIONS = currentRagCompatibility({
  embeddingModel: 'model-a',
  embeddingDimensions: 384,
});
const COMPATIBILITY: RagIntegrityMode = {
  mode: 'COMPATIBILITY_REQUIRED',
  expectedVersions: EXPECTED_VERSIONS,
};

function claim(overrides: Partial<ResolvedClaim> = {}): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    locationMention: {
      text: 'r1',
      start: 0,
      end: 2,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: null,
      communityId: R1,
      settlementId: null,
    },
    evidenceText: 'e',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 's',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
    ...overrides,
  };
}

function item(overrides: Partial<ClaimSkeletonItem> = {}): ClaimSkeletonItem {
  return {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    role: LocationMentionRole.TARGET,
    scopeType: ThreatScope.COMMUNITY,
    movementDirection: null,
    infoHorizon: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    locationPlaceholder: 'COMMUNITY_1_1',
    contextRawMessageId: null,
    replyDepth: null,
    ...overrides,
  };
}

function occurrence(
  provenance: ClaimLocationSource,
  rawMessageId: string,
  replyDepth: number | null,
) {
  return {
    mentionText: 'x',
    start: 0,
    end: 1,
    provenance,
    rawMessageId,
    replyDepth,
  };
}

/** Grammar-valid metadata of the k-th community of state group 1. */
function meta(
  overrides: Partial<LocationPlaceholderMeta> = {},
  typeOrdinal = 1,
): LocationPlaceholderMeta {
  return {
    regionId: R1,
    provenance: ClaimLocationSource.CURRENT,
    occurrences: [occurrence(ClaimLocationSource.CURRENT, CURRENT_RAW, null)],
    ...communityPlaceholderMeta(typeOrdinal),
    ...overrides,
  };
}

function unresolvedMeta(
  overrides: Partial<LocationPlaceholderMeta> = {},
): LocationPlaceholderMeta {
  return {
    regionId: null,
    unresolved: true,
    provenance: ClaimLocationSource.CURRENT,
    occurrences: [occurrence(ClaimLocationSource.CURRENT, CURRENT_RAW, null)],
    ...overrides,
  };
}

/** A structurally valid one-claim ACTIONABLE row on COMMUNITY_1_1 = R1. */
function row(
  overrides: Partial<RagExperienceIntegrityInput> = {},
): RagExperienceIntegrityInput {
  return {
    resolvedClaims: [claim()],
    claimSkeleton: [item()],
    locationPlaceholders: { COMMUNITY_1_1: meta() },
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    ...overrides,
  };
}

function versions(overrides: RagVersionMetadata = {}): RagVersionMetadata {
  return {
    embeddingModel: EXPECTED_VERSIONS.embeddingModel,
    embeddingDimensions: EXPECTED_VERSIONS.embeddingDimensions,
    embeddingVersion: EXPECTED_VERSIONS.embeddingVersion,
    canonicalizerVersion: EXPECTED_VERSIONS.canonicalizerVersion,
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
    skeletonVersion: EXPECTED_VERSIONS.skeletonVersion,
    schemaVersion: EXPECTED_VERSIONS.schemaVersion,
    ...overrides,
  };
}

/** Port Aldin is the reply antecedent and the continued target: one placeholder. */
function continuationRow(
  mapping: LocationPlaceholderMapping = {
    COMMUNITY_1_1: meta({
      occurrences: [
        occurrence(ClaimLocationSource.CURRENT, CURRENT_RAW, null),
        occurrence(ClaimLocationSource.REPLY, PARENT_RAW, 1),
      ],
    }),
  },
  context: {
    contextRawMessageId?: string | null;
    replyDepth?: number | null;
  } = {
    contextRawMessageId: PARENT_RAW,
    replyDepth: 1,
  },
): RagExperienceIntegrityInput {
  const relation = {
    locationSource: ClaimLocationSource.REPLY,
    contextRelation: ClaimContextRelation.CONTINUATION,
    ...context,
  };
  return row({
    resolvedClaims: [claim(relation)],
    claimSkeleton: [item(relation)],
    locationPlaceholders: mapping,
  });
}

function validate(
  input: RagExperienceIntegrityInput,
  mode: RagIntegrityMode = STRUCTURAL,
) {
  return validateRagExperienceIntegrity(input, mode);
}

describe('validateRagExperienceIntegrity: valid rows', () => {
  it('accepts a CURRENT claim bound to a resolved placeholder', () => {
    const result = validate(row());

    expect(result).toEqual({
      mode: 'STRUCTURAL_ONLY',
      validForRetrieval: true,
      fatalReasons: [],
      warnings: [],
      diagnostics: [],
      diagnosticsTotal: 0,
      diagnosticsTruncated: false,
    });
  });

  it('accepts a DEFAULT claim without a placeholder', () => {
    const source = { locationSource: ClaimLocationSource.DEFAULT };
    const result = validate(
      row({
        resolvedClaims: [claim(source)],
        claimSkeleton: [item({ ...source, locationPlaceholder: null })],
        locationPlaceholders: {},
      }),
    );

    expect(result.validForRetrieval).toBe(true);
    expect(result.fatalReasons).toEqual([]);
  });

  it('accepts a CONTINUATION bound to the antecedent occurrence of the same placeholder', () => {
    const result = validate(continuationRow());

    expect(result.fatalReasons).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('does not treat a kept candidate group as fatal when the chosen region is in it', () => {
    const result = validate(
      row({
        locationPlaceholders: {
          COMMUNITY_1_1: meta({
            unresolved: false,
            candidateGroup: [
              { regionId: R1, regionType: 'COMMUNITY' },
              { regionId: R2, regionType: 'COMMUNITY' },
            ],
          }),
        },
      }),
    );

    expect(result.validForRetrieval).toBe(true);
  });

  it('keeps an unused unresolved placeholder as a warning only', () => {
    const result = validate(
      row({
        locationPlaceholders: {
          COMMUNITY_1_1: meta(),
          UNRESOLVED_1: unresolvedMeta(),
          COMMUNITY_1_2: meta({ regionId: R3 }, 2),
        },
      }),
    );

    expect(result.validForRetrieval).toBe(true);
    expect(result.warnings).toEqual([
      'UNUSED_UNRESOLVED_PLACEHOLDER',
      'UNUSED_PLACEHOLDER',
    ]);
    expect(result.diagnostics).toEqual([
      { code: 'UNUSED_UNRESOLVED_PLACEHOLDER', placeholder: 'UNRESOLVED_1' },
      { code: 'UNUSED_PLACEHOLDER', placeholder: 'COMMUNITY_1_2' },
    ]);
  });
});

describe('validateRagExperienceIntegrity: fatal structure', () => {
  it('flags a claim whose target placeholder is missing as TARGET_PLACEHOLDER_MISSING', () => {
    const result = validate(
      row({
        claimSkeleton: [item({ locationPlaceholder: null })],
        locationPlaceholders: {
          UNRESOLVED_1: unresolvedMeta({
            candidateGroup: [
              { regionId: R1, regionType: 'COMMUNITY' },
              { regionId: R2, regionType: 'COMMUNITY' },
            ],
          }),
        },
      }),
    );

    expect(result.validForRetrieval).toBe(false);
    expect(result.fatalReasons).toEqual(['TARGET_PLACEHOLDER_MISSING']);
    expect(result.warnings).toEqual(['UNUSED_UNRESOLVED_PLACEHOLDER']);
    expect(result.diagnostics[0]).toEqual({
      code: 'TARGET_PLACEHOLDER_MISSING',
      claimIndex: 0,
    });
  });

  it('flags a skeleton placeholder missing from the mapping', () => {
    const result = validate(
      row({ claimSkeleton: [item({ locationPlaceholder: 'COMMUNITY_1_2' })] }),
    );

    expect(result.fatalReasons).toEqual(['PLACEHOLDER_NOT_IN_MAPPING']);
  });

  it.each([
    ['regionId=null', meta({ regionId: null }), 'regionId'],
    ['unresolved=true', meta({ unresolved: true }), 'unresolved'],
  ])(
    'flags a used placeholder with %s as PLACEHOLDER_UNRESOLVED and a name contradiction',
    (_, value, field) => {
      const result = validate(
        row({ locationPlaceholders: { COMMUNITY_1_1: value } }),
      );

      expect(result.fatalReasons).toEqual([
        'PLACEHOLDER_UNRESOLVED',
        'PLACEHOLDER_GEO_MISMATCH',
      ]);
      expect(result.diagnostics[0]).toEqual({
        code: 'PLACEHOLDER_UNRESOLVED',
        claimIndex: 0,
        placeholder: 'COMMUNITY_1_1',
        field,
      });
    },
  );

  it('flags a chosen region outside the present candidate group', () => {
    const result = validate(
      row({
        locationPlaceholders: {
          COMMUNITY_1_1: meta({
            candidateGroup: [
              { regionId: R2, regionType: 'COMMUNITY' },
              { regionId: R3, regionType: 'COMMUNITY' },
            ],
          }),
        },
      }),
    );

    expect(result.fatalReasons).toEqual(['PLACEHOLDER_CANDIDATE_CONFLICT']);
  });

  it('flags a placeholder region different from the claim target', () => {
    const result = validate(
      row({ locationPlaceholders: { COMMUNITY_1_1: meta({ regionId: R2 }) } }),
    );

    expect(result.fatalReasons).toEqual(['PLACEHOLDER_REGION_MISMATCH']);
  });

  it('flags a CURRENT claim on a placeholder that only occurs in the reply chain', () => {
    const result = validate(
      row({
        locationPlaceholders: {
          COMMUNITY_1_1: meta({
            provenance: ClaimLocationSource.REPLY,
            occurrences: [occurrence(ClaimLocationSource.REPLY, PARENT_RAW, 1)],
          }),
        },
      }),
    );

    expect(result.fatalReasons).toEqual(['PLACEHOLDER_PROVENANCE_MISMATCH']);
  });

  it('flags a skeleton/claim count mismatch', () => {
    const result = validate(row({ claimSkeleton: [item(), item()] }));

    expect(result.fatalReasons).toContain('SKELETON_CLAIM_COUNT_MISMATCH');
  });

  it.each([
    ['action', { action: ThreatAction.END }],
    ['threatType', { threatType: ThreatType.STORM_WIND }],
    ['scopeType', { scopeType: ThreatScope.STATE }],
    ['locationSource', { locationSource: ClaimLocationSource.REPLY }],
    ['role', { role: LocationMentionRole.VIA }],
  ] as const)(
    'flags a skeleton %s differing from its claim',
    (field, override) => {
      const result = validate(row({ claimSkeleton: [item(override)] }));

      expect(result.fatalReasons).toContain('SKELETON_CLAIM_MISMATCH');
      expect(result.diagnostics).toContainEqual({
        code: 'SKELETON_CLAIM_MISMATCH',
        claimIndex: 0,
        field,
      });
    },
  );

  it.each([
    ['replyDepth', { replyDepth: 2 }],
    ['contextRawMessageId', { contextRawMessageId: 'raw-other' }],
  ])('flags a skeleton %s contradicting the claim', (_, override) => {
    const input = continuationRow();
    const [stored] = input.claimSkeleton as ClaimSkeletonItem[];
    const result = validate({
      ...input,
      claimSkeleton: [{ ...stored, ...override } as ClaimSkeletonItem],
    });

    expect(result.fatalReasons).toEqual(['SKELETON_CONTEXT_MISMATCH']);
  });

  it('flags a CONTINUATION whose antecedent has no occurrence in the mapping', () => {
    const result = validate(
      continuationRow({
        COMMUNITY_1_1: meta({
          occurrences: [
            occurrence(ClaimLocationSource.CURRENT, CURRENT_RAW, null),
            occurrence(ClaimLocationSource.REPLY, 'raw-other', 1),
          ],
        }),
      }),
    );

    expect(result.fatalReasons).toEqual(['REPLY_ANTECEDENT_UNBOUND']);
    expect(result.diagnostics[0]?.field).toBe('ANTECEDENT_UNBOUND');
  });

  it('flags a CONTINUATION without any antecedent reference', () => {
    const result = validate(
      continuationRow(undefined, {
        contextRawMessageId: null,
        replyDepth: null,
      }),
    );

    expect(result.fatalReasons).toEqual(['REPLY_ANTECEDENT_UNBOUND']);
    expect(result.diagnostics[0]?.field).toBe('CONTEXT_MISSING');
  });

  it.each([
    ['null jsonb', { resolvedClaims: null }, 'MALFORMED_CLAIMS'],
    ['a string skeleton', { claimSkeleton: 'x' }, 'MALFORMED_SKELETON'],
    [
      'an array mapping',
      { locationPlaceholders: [] },
      'MALFORMED_PLACEHOLDERS',
    ],
    [
      'a claim failing Zod',
      { resolvedClaims: [{ kind: 'THREAT' }] },
      'MALFORMED_CLAIMS',
    ],
    [
      'a skeleton item without kind',
      { claimSkeleton: [{ action: 'START' }] },
      'MALFORMED_SKELETON',
    ],
    [
      'a non-object mapping entry',
      { locationPlaceholders: { COMMUNITY_1_1: 'R1' } },
      'MALFORMED_PLACEHOLDERS',
    ],
  ])('reports %s without throwing', (_, override, code) => {
    const result = validate(row(override));

    expect(result.validForRetrieval).toBe(false);
    expect(result.fatalReasons).toContain(code);
  });
});

describe('validateRagExperienceIntegrity: message level', () => {
  it('accepts a NON_ACTIONABLE row without claims, keeping placeholders as warnings', () => {
    const result = validate(
      row({
        resolvedClaims: [],
        claimSkeleton: [],
        messageDecision: MessageDecision.NON_ACTIONABLE,
        messageClass: MessageClass.WEATHER,
        locationPlaceholders: {
          COMMUNITY_1_1: meta(),
          UNRESOLVED_1: unresolvedMeta(),
        },
      }),
    );

    expect(result.validForRetrieval).toBe(true);
    expect(result.warnings).toEqual([
      'UNUSED_UNRESOLVED_PLACEHOLDER',
      'UNUSED_PLACEHOLDER',
    ]);
  });

  it('flags a NON_ACTIONABLE row with claims as INVALID_NEGATIVE_LABEL', () => {
    const result = validate(
      row({
        messageDecision: MessageDecision.NON_ACTIONABLE,
        messageClass: MessageClass.WEATHER,
      }),
    );

    expect(result.fatalReasons).toEqual(['INVALID_NEGATIVE_LABEL']);
  });

  it('flags a NON_ACTIONABLE row that keeps a skeleton without claims', () => {
    const result = validate(
      row({
        resolvedClaims: [],
        messageDecision: MessageDecision.NON_ACTIONABLE,
        messageClass: MessageClass.WEATHER,
      }),
    );

    expect(result.fatalReasons).toEqual(['SKELETON_CLAIM_COUNT_MISMATCH']);
  });

  it('flags an ACTIONABLE class that disagrees with the claims', () => {
    const result = validate(row({ messageClass: MessageClass.INFO }));

    expect(result.fatalReasons).toEqual(['ACTIONABLE_CLASS_CLAIMS_MISMATCH']);
  });

  it('flags an UNRESOLVED message decision', () => {
    const result = validate(
      row({ messageDecision: MessageDecision.UNRESOLVED }),
    );

    expect(result.fatalReasons).toEqual(['UNRESOLVED_NOT_REVIEWABLE']);
  });

  it('keeps a row without a message decision as a warning only', () => {
    const result = validate(row({ messageDecision: null, messageClass: null }));

    expect(result.validForRetrieval).toBe(true);
    expect(result.warnings).toEqual(['MISSING_MESSAGE_DECISION']);
  });
});

describe('validateRagExperienceIntegrity: explicit version mode', () => {
  it('does not look at versions in STRUCTURAL_ONLY mode', () => {
    const result = validate(row({ versions: { schemaVersion: 'old' } }));

    expect(result.validForRetrieval).toBe(true);
  });

  it('accepts current versions and rejects other schema versions in COMPATIBILITY_REQUIRED mode', () => {
    expect(
      validate(row({ versions: versions() }), COMPATIBILITY).fatalReasons,
    ).toEqual([]);
    for (const schemaVersion of ['1', '2']) {
      expect(
        validate(row({ versions: versions({ schemaVersion }) }), COMPATIBILITY)
          .fatalReasons,
      ).toEqual(['INCOMPATIBLE_VERSIONS']);
    }
  });

  it('treats absent version metadata as fatal instead of skipping the check', () => {
    const result = validate(row(), COMPATIBILITY);

    expect(result.fatalReasons).toEqual(['MISSING_VERSION_METADATA']);
    expect(result.diagnostics[0]?.field).toBe('versions');
  });

  it.each(RAG_VERSION_METADATA_FIELDS.map((field) => [field]))(
    'reports a missing and a mismatched %s',
    (field) => {
      const missing = validate(
        row({ versions: versions({ [field]: null }) }),
        COMPATIBILITY,
      );
      const mismatched = validate(
        row({ versions: versions({ [field]: 'other' }) }),
        COMPATIBILITY,
      );

      expect(missing.fatalReasons).toEqual(['MISSING_VERSION_METADATA']);
      expect(missing.diagnostics[0]?.field).toBe(field);
      expect(mismatched.fatalReasons).toEqual(['INCOMPATIBLE_VERSIONS']);
      expect(mismatched.diagnostics[0]?.field).toBe(field);
    },
  );
});

describe('validateRagExperienceIntegrity: determinism and bounds', () => {
  it('returns the same result twice and never mutates the input', () => {
    const input = deepFreeze(
      row({
        claimSkeleton: [item({ locationPlaceholder: null })],
        locationPlaceholders: { UNRESOLVED_1: unresolvedMeta() },
      }),
    );
    const snapshot = JSON.stringify(input);

    const first = validate(input, COMPATIBILITY);
    const second = validate(input, COMPATIBILITY);

    expect(second).toEqual(first);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('reports fatal reasons in the fixed code order regardless of discovery order', () => {
    const result = validate(
      row({
        messageDecision: MessageDecision.UNRESOLVED,
        claimSkeleton: [item({ locationPlaceholder: 'COMMUNITY_1_9' })],
      }),
      COMPATIBILITY,
    );

    expect(result.fatalReasons).toEqual([
      'PLACEHOLDER_NOT_IN_MAPPING',
      'UNRESOLVED_NOT_REVIEWABLE',
      'MISSING_VERSION_METADATA',
    ]);
  });

  it('caps diagnostics and reports the total and truncation', () => {
    const count = RAG_INTEGRITY_MAX_DIAGNOSTICS + 5;
    const claims = Array.from({ length: count }, (_, index) =>
      claim({ index }),
    );
    const skeleton = claims.map(() => item({ locationPlaceholder: null }));
    const result = validate(
      row({ resolvedClaims: claims, claimSkeleton: skeleton }),
    );

    expect(result.diagnostics).toHaveLength(RAG_INTEGRITY_MAX_DIAGNOSTICS);
    expect(result.diagnosticsTotal).toBe(count + 1);
    expect(result.diagnosticsTruncated).toBe(true);
  });
});

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
