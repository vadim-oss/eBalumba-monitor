import {
  MessageClass,
  MessageDecision,
  ThreatType,
  UnknownSemanticRole,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';

export interface UnknownMention {
  text: string;
  normalizedText: string;
  start: number;
  end: number;
  semanticRole: UnknownSemanticRole;
  predictedThreatType: ThreatType | null;
  confidence: number;
  evidence: string;
}

export interface MessageUnderstandingResult {
  decision: MessageDecision;
  messageClass: MessageClass;
  decisionConfidence: number;
  claims: ResolvedClaim[];
  unknownMentions: UnknownMention[];
  evidence: string;
}
