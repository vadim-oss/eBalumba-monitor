import {
  DatasetValidationGate,
  datasetRowNeedsIntegrityCheck,
} from './dataset-integrity-gate';
import { MessageLevelLabelError } from './message-level-label';
import { RagIntegrityViolationError } from '../verified-promotion-policy';
import {
  DatasetImportIntegrityError,
  assertDatasetGateValid,
} from '../testing/dataset-import';
import {
  corruptedIntegrityRepresentation,
  validIntegrityRepresentation,
} from './fixtures/integrity-rows';

const actionable = { messageDecision: 'ACTIONABLE', messageClass: 'THREAT' };
const verified = {
  reviewed: true,
  quality: 'VERIFIED',
  split: 'VERIFIED_CORPUS',
};
const golden = {
  reviewed: true,
  quality: 'GOLDEN_HOLDOUT',
  split: 'GOLDEN_HOLDOUT',
};

function row(
  id: string,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  return { id, ...fields };
}

/** The import pre-pass: inspect every row, then assert the verdict. */
function prePass(rows: Array<Record<string, unknown>>): unknown {
  const gate = new DatasetValidationGate();
  for (const item of rows) {
    gate.inspectRow(item);
  }
  try {
    assertDatasetGateValid(gate);
    return null;
  } catch (error) {
    return error;
  }
}

describe('dataset integrity gate: import pre-pass regression', () => {
  it.each([
    ['reviewed VERIFIED corpus', { ...verified }, true],
    ['reviewed GOLDEN', { ...golden }, true],
    ['unreviewed GOLDEN', { ...golden, reviewed: false }, false],
    [
      'SILVER',
      { reviewed: true, quality: 'SILVER', split: 'VERIFIED_CORPUS' },
      false,
    ],
    [
      'VERIFIED outside the corpus split',
      { ...verified, split: 'GOLDEN_HOLDOUT' },
      false,
    ],
  ])('checks the structure of a %s row: %p', (_, fields, expected) => {
    expect(datasetRowNeedsIntegrityCheck(row('r', fields))).toBe(expected);
  });

  it('passes valid reviewed rows', () => {
    expect(
      prePass([
        row('v', {
          ...verified,
          ...validIntegrityRepresentation(),
          ...actionable,
        }),
        row('g', {
          ...golden,
          ...validIntegrityRepresentation(),
          ...actionable,
        }),
      ]),
    ).toBeNull();
  });

  it.each([
    ['VERIFIED', verified],
    ['GOLDEN', golden],
  ])(
    'refuses a structurally corrupted reviewed %s row as an integrity violation',
    (_, place) => {
      const error = prePass([
        row('bad', {
          ...place,
          ...corruptedIntegrityRepresentation(),
          ...actionable,
        }),
      ]);

      expect(error).toBeInstanceOf(RagIntegrityViolationError);
      expect(error).toMatchObject({
        rejected: [
          expect.objectContaining({
            id: 'bad',
            fatalReasons: ['TARGET_PLACEHOLDER_MISSING'],
          }),
        ],
      });
    },
  );

  it('throws MessageLevelLabelError for a label-only problem of a VERIFIED row', () => {
    const error = prePass([
      row('label', {
        ...verified,
        ...validIntegrityRepresentation(),
        messageDecision: null,
        messageClass: null,
      }),
    ]);

    expect(error).toBeInstanceOf(MessageLevelLabelError);
    expect((error as MessageLevelLabelError).violations).toEqual([
      { id: 'label', reason: 'MISSING_MESSAGE_DECISION' },
    ]);
  });

  it('does not check message-level labels of GOLDEN rows', () => {
    expect(
      prePass([
        row('g', {
          ...golden,
          ...validIntegrityRepresentation(),
          messageDecision: null,
          messageClass: null,
        }),
      ]),
    ).toBeNull();
  });

  it('ignores corrupted rows import does not check', () => {
    expect(
      prePass([
        row('silver', {
          reviewed: true,
          quality: 'SILVER',
          split: 'VERIFIED_CORPUS',
          ...corruptedIntegrityRepresentation(),
        }),
        row('unreviewed', {
          ...golden,
          reviewed: false,
          ...corruptedIntegrityRepresentation(),
        }),
      ]),
    ).toBeNull();
  });

  it('reports both kinds together and lets integrity win', () => {
    const error = prePass([
      row('bad', {
        ...verified,
        ...corruptedIntegrityRepresentation(),
        ...actionable,
      }),
      row('label', {
        ...verified,
        ...validIntegrityRepresentation(),
        messageDecision: null,
        messageClass: null,
      }),
    ]);

    expect(error).toBeInstanceOf(RagIntegrityViolationError);
    expect(
      (error as DatasetImportIntegrityError).extra.messageLevelCounts,
    ).toEqual({
      MISSING_MESSAGE_DECISION: 1,
    });
  });

  it('report() shows the same outcome without throwing', () => {
    const gate = new DatasetValidationGate();
    const inspection = gate.inspectRow(
      row('bad', {
        ...verified,
        ...corruptedIntegrityRepresentation(),
        messageDecision: null,
        messageClass: null,
      }),
    );

    expect(inspection).toEqual({
      verified: true,
      golden: false,
      messageLevel: 'MISSING_MESSAGE_DECISION',
      fatalReasons: ['TARGET_PLACEHOLDER_MISSING'],
    });
    expect(gate.report()).toMatchObject({
      status: 'INTEGRITY_VIOLATIONS',
      messageLevel: [{ id: 'bad', reason: 'MISSING_MESSAGE_DECISION' }],
    });
  });
});
