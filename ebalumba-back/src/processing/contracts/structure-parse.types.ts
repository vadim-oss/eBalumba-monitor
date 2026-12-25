import {
  LocationMentionRole,
  MessageClass,
  MovementDirection,
  ThreatType,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { LocationMentionOccurrence } from '../claims/location-mentions';
import type { ThreatMention } from '../dictionaries/threat-keywords';

export interface StructureParseSection {
  kind: string;
  start: number;
  end: number;
  text: string;
}

export interface StructureParseThreat {
  threatType: ThreatType;
  start: number;
  end: number;
  text: string;
}

export interface StructureParseLocation {
  start: number;
  end: number;
  text: string;
  role: LocationMentionRole | 'CONTEXT' | 'SPATIAL_REFERENCE' | 'UNRESOLVED';
  regionId: string | null;
  ambiguous: boolean;
}

export interface StructureParseResult {
  matched: boolean;
  deterministicFinalizable: boolean;
  reason: string;
  sections: StructureParseSection[];
  threatMentions: StructureParseThreat[];
  locations: StructureParseLocation[];
  movementDirection: MovementDirection | null;
  contextOnlyHeaderLocation: boolean;
  unconsumedText: string;
  unconsumedTextLength: number;
  diagnostics: string[];
  claims: ResolvedClaim[];
  directions: MovementDirection[];
  /**
   * Set by a contract whose complete match means "no threat here" (an
   * official alert relay): finalized without claims as this class with
   * decision NON_ACTIONABLE.
   */
  nonActionable?: { messageClass: MessageClass; reason: string } | null;
}

export interface StructureParser {
  key: string;
  version: string;
  supportedOutputSchemaVersions: readonly string[];
  parse(input: StructureParserInput): StructureParseResult;
}

export interface StructureParserInput {
  text: string;
  locationMentions: LocationMentionOccurrence[];
  threatMentions: ThreatMention[];
  config?: unknown;
  parserVersion?: string;
  outputSchemaVersion?: string;
}

export interface AssignedStructureContract {
  definitionId: string;
  code: string;
  version: string;
  parserKey: string;
  parserVersion: string;
  outputSchemaVersion: string;
  enabled: boolean;
  priority: number;
  fullMatchRequired: boolean;
  supportsMultipleClaims: boolean;
  supportsReplySemantics: boolean;
  config: unknown;
  configHash: string | null;
}
