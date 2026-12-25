import { messageLevelLabelViolation } from './message-level-label';

const THREAT = [{ kind: 'THREAT' }];
const INFO = [{ kind: 'INFO' }];

describe('messageLevelLabelViolation', () => {
  it.each([
    ['missing label', { resolvedClaims: [] }, 'MISSING_MESSAGE_DECISION'],
    [
      'unknown class',
      {
        messageDecision: 'NON_ACTIONABLE',
        messageClass: 'X',
        resolvedClaims: [],
      },
      'MISSING_MESSAGE_DECISION',
    ],
    [
      'UNRESOLVED empty',
      {
        messageDecision: 'UNRESOLVED',
        messageClass: 'UNCERTAIN',
        resolvedClaims: [],
      },
      'UNRESOLVED_NOT_REVIEWABLE',
    ],
    [
      'UNRESOLVED with claims',
      {
        messageDecision: 'UNRESOLVED',
        messageClass: 'THREAT',
        resolvedClaims: THREAT,
      },
      'UNRESOLVED_NOT_REVIEWABLE',
    ],
    [
      'NON_ACTIONABLE with claims',
      {
        messageDecision: 'NON_ACTIONABLE',
        messageClass: 'NEWS',
        resolvedClaims: THREAT,
      },
      'INVALID_NEGATIVE_LABEL',
    ],
    [
      'NON_ACTIONABLE THREAT class',
      {
        messageDecision: 'NON_ACTIONABLE',
        messageClass: 'THREAT',
        resolvedClaims: [],
      },
      'INVALID_NEGATIVE_LABEL',
    ],
    [
      'NON_ACTIONABLE UNCERTAIN class',
      {
        messageDecision: 'NON_ACTIONABLE',
        messageClass: 'UNCERTAIN',
        resolvedClaims: [],
      },
      'INVALID_NEGATIVE_LABEL',
    ],
    [
      'ACTIONABLE without claims',
      {
        messageDecision: 'ACTIONABLE',
        messageClass: 'THREAT',
        resolvedClaims: [],
      },
      'ACTIONABLE_CLASS_CLAIMS_MISMATCH',
    ],
    [
      'ACTIONABLE INFO class with threat claims',
      {
        messageDecision: 'ACTIONABLE',
        messageClass: 'INFO',
        resolvedClaims: THREAT,
      },
      'ACTIONABLE_CLASS_CLAIMS_MISMATCH',
    ],
    [
      'ACTIONABLE SERVICE class',
      {
        messageDecision: 'ACTIONABLE',
        messageClass: 'SERVICE',
        resolvedClaims: THREAT,
      },
      'ACTIONABLE_CLASS_CLAIMS_MISMATCH',
    ],
  ])('rejects %s', (_name, row, reason) => {
    expect(messageLevelLabelViolation(row)).toBe(reason);
  });

  it.each([
    [
      'NON_ACTIONABLE NEWS',
      {
        messageDecision: 'NON_ACTIONABLE',
        messageClass: 'NEWS',
        resolvedClaims: [],
      },
    ],
    [
      'NON_ACTIONABLE OTHER',
      {
        messageDecision: 'NON_ACTIONABLE',
        messageClass: 'OTHER',
        resolvedClaims: [],
      },
    ],
    [
      'ACTIONABLE THREAT',
      {
        messageDecision: 'ACTIONABLE',
        messageClass: 'THREAT',
        resolvedClaims: THREAT,
      },
    ],
    [
      'ACTIONABLE INFO',
      {
        messageDecision: 'ACTIONABLE',
        messageClass: 'INFO',
        resolvedClaims: INFO,
      },
    ],
  ])('accepts %s', (_name, row) => {
    expect(messageLevelLabelViolation(row)).toBeNull();
  });
});
