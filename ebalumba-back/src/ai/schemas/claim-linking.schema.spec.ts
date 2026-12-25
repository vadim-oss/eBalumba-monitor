import {
  InfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import {
  ClaimLinkingResponseSchema,
  ClaimLinkingResponseSchemaWithoutEvidence,
  LinkedClaimItemSchema,
  normalizeClaimLinkingResponse,
} from './claim-linking.schema';
import { claimLinkingPrompt } from '../prompts/claim-linking.prompt';
import { promptItemSchema } from '../batch/llm-batch.schema';
import { MessageClass, MessageDecision } from '../../common/enums';

describe('ClaimLinkingResponseSchemaWithoutEvidence', () => {
  const claim = {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.FLOOD,
    locationMentionText: 'riverton',
    regionId: 'c0000000-0000-4000-8000-000000000004',
    relationConfidence: 0.8,
    reasoningSummary: 'flash flood named for riverton',
    unresolved: false,
  };
  const mention = {
    text: 'Storm Ada',
    start: 0,
    end: 9,
    semanticRole: 'MODEL',
    confidence: 0.7,
  };
  const response = {
    decision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    decisionConfidence: 0.9,
    claims: [claim],
    unknownMentions: [mention],
  };

  it('is a different contract from the evidence schema', () => {
    expect(ClaimLinkingResponseSchemaWithoutEvidence).not.toBe(
      ClaimLinkingResponseSchema,
    );
    expect(ClaimLinkingResponseSchema.safeParse(response).success).toBe(false);
    expect(
      ClaimLinkingResponseSchemaWithoutEvidence.safeParse(response).success,
    ).toBe(true);
    expect(
      ClaimLinkingResponseSchemaWithoutEvidence.safeParse({
        ...response,
        evidence: 'flash flood',
        claims: [{ ...claim, evidenceText: 'flash flood' }],
      }).success,
    ).toBe(true);
  });

  it('is what the evidence flag selects for the claim-linking prompt', () => {
    expect(promptItemSchema(claimLinkingPrompt, true)).toBe(
      ClaimLinkingResponseSchema,
    );
    expect(promptItemSchema(claimLinkingPrompt, false)).toBe(
      ClaimLinkingResponseSchemaWithoutEvidence,
    );
  });

  it('normalizes missing evidence to empty strings for the pipeline', () => {
    const parsed = ClaimLinkingResponseSchemaWithoutEvidence.parse(response);
    const normalized = normalizeClaimLinkingResponse(parsed);
    expect(normalized.evidence).toBe('');
    expect(normalized.claims[0].evidenceText).toBe('');
    expect(normalized.unknownMentions[0].evidence).toBe('');
    expect(LinkedClaimItemSchema.safeParse(normalized.claims[0]).success).toBe(
      true,
    );
  });
});

describe('LinkedClaimItemSchema forecast contract', () => {
  const threatBase = {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.FLOOD,
    locationMentionText: null,
    regionId: null,
    evidenceText: 'flash flood warning',
    relationConfidence: 0.8,
    reasoningSummary: 'threat',
    unresolved: true,
  };
  const infoBase = {
    kind: SignalKind.INFO,
    action: ThreatAction.UNKNOWN,
    threatType: null,
    locationMentionText: null,
    regionId: null,
    evidenceText: 'possible flooding within 2-3 hours',
    relationConfidence: 0.8,
    reasoningSummary: 'info_forecast',
    unresolved: true,
  };

  it('rejects THREAT claims that include forecast minutes', () => {
    expect(
      LinkedClaimItemSchema.safeParse({
        ...threatBase,
        earliestMinutes: 120,
        latestMinutes: 180,
      }).success,
    ).toBe(false);
  });

  it('rejects INFO forecast without a horizon', () => {
    expect(
      LinkedClaimItemSchema.safeParse({
        ...infoBase,
        infoHorizon: null,
        earliestMinutes: 120,
        latestMinutes: 180,
      }).success,
    ).toBe(false);
  });

  it('accepts INFO forecast with a horizon and ordered minutes', () => {
    expect(
      LinkedClaimItemSchema.parse({
        ...infoBase,
        infoHorizon: InfoHorizon.SHORT_LIVED,
        earliestMinutes: 120,
        latestMinutes: 180,
      }),
    ).toMatchObject({
      kind: SignalKind.INFO,
      infoHorizon: InfoHorizon.SHORT_LIVED,
      earliestMinutes: 120,
      latestMinutes: 180,
    });
  });

  it('rejects inverted minute ranges', () => {
    expect(
      LinkedClaimItemSchema.safeParse({
        ...infoBase,
        infoHorizon: InfoHorizon.SHORT_LIVED,
        earliestMinutes: 180,
        latestMinutes: 120,
      }).success,
    ).toBe(false);
  });
});
