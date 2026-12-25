import {
  InputContractKind,
  MessageClass,
  SourceType,
} from '../../common/enums';
import { ResolvedClaimSchema } from '../../ai/schemas/resolved-claim.schema';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { shouldPersistClaim } from '../claims/should-persist-claim';
import {
  contextResolutionRequired,
  isIncompleteCurrentParse,
} from '../claims/reply-context-routing';
import type { ProcessingState } from '../state/processing-state';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { AssignedStructureContract } from './structure-parse.types';
import type { StructureParseResult } from './structure-parse.types';
import { getStructureParser } from './parser-registry';
import { parseStructureHints, type StructureHints } from './structure-hints';

const FORGED_CONTRACT_PAYLOAD_KEYS = [
  'trusted',
  'contractId',
  'inputContractKind',
  'issuedInputContract',
  'validated',
  'inputContractId',
  'inputContractVersion',
  'matchedContractDefinitionId',
  'contractCode',
  'contractVersion',
  'contractMatched',
  'contractValidated',
] as const;

export function payloadLooksLikeContract(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return FORGED_CONTRACT_PAYLOAD_KEYS.some((key) => record[key] != null);
}

export function stripContractFieldsFromPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload ?? null;
  }
  const record = { ...(payload as Record<string, unknown>) };
  for (const key of FORGED_CONTRACT_PAYLOAD_KEYS) {
    delete record[key];
  }
  return record;
}

export function parseResolvedClaims(value: unknown): ResolvedClaim[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const parsed: ResolvedClaim[] = [];
  for (const item of value) {
    const result = ResolvedClaimSchema.safeParse(item);
    if (!result.success) {
      return [];
    }
    parsed.push(result.data);
  }
  return parsed;
}

export function evaluateDeterministicFinalization(state: ProcessingState): {
  eligible: boolean;
  reason: string;
} {
  if (state.message.sourceType === SourceType.DATASET) {
    return { eligible: false, reason: 'mock_source' };
  }
  if (!state.message.sourceIsOfficial) {
    return { eligible: false, reason: 'not_official' };
  }
  if (!state.contract.matched) {
    return {
      eligible: false,
      reason:
        state.decision.deterministicFinalizationReason &&
        state.decision.deterministicFinalizationReason !== 'not_evaluated'
          ? state.decision.deterministicFinalizationReason
          : 'no_contract_match',
    };
  }
  if (!state.contract.validated) {
    return {
      eligible: false,
      reason:
        state.decision.deterministicFinalizationReason || 'contract_invalid',
    };
  }
  if (
    contextResolutionRequired(state) &&
    !state.contract.supportsReplySemantics
  ) {
    return { eligible: false, reason: 'reply_semantics_unsupported' };
  }
  const relay = contractNonActionable(state);
  if (relay) {
    return { eligible: true, reason: relay.reason };
  }
  const claims = parseResolvedClaims(state.contract.claims).filter(
    shouldPersistClaim,
  );
  if (claims.length === 0 || isIncompleteCurrentParse(claims)) {
    return { eligible: false, reason: 'incomplete_claims' };
  }
  return { eligible: true, reason: 'trusted_structured_contract' };
}

/**
 * The validated contract says "no threat here" (an official alert relay):
 * the message is finalized without claims as this class.
 */
export function contractNonActionable(
  state: ProcessingState,
): { messageClass: MessageClass; reason: string } | null {
  if (!state.contract.matched || !state.contract.validated) {
    return null;
  }
  return state.contract.parseResult?.nonActionable ?? null;
}

export function canFinalizeDeterministically(state: ProcessingState): boolean {
  return evaluateDeterministicFinalization(state).eligible;
}

/** Unmatched reasons that mean the contract row itself is unusable. */
const CONTRACT_SETUP_FAILURES = new Set([
  'incompatible_parser_version',
  'invalid_parser_config',
]);

export function matchAssignedContracts(input: {
  state: ProcessingState;
  assigned: AssignedStructureContract[];
}): StructureParseResult | null {
  const { state, assigned } = input;
  const enabled = assigned.filter((item) => item.enabled);
  if (enabled.length === 0) {
    applyUnmatched(state, 'no_assigned_contracts');
    return null;
  }
  const ranked = [...enabled].sort(
    (left, right) => right.priority - left.priority,
  );
  const matches: Array<{
    contract: AssignedStructureContract;
    parsed: StructureParseResult;
  }> = [];
  for (const contract of ranked) {
    const parser = getStructureParser(contract.parserKey);
    if (!parser) {
      state.contract.parserDiagnostics.push(
        `unknown_parser:${contract.parserKey}`,
      );
      continue;
    }
    // The engine checks the version pair and validates the config itself.
    const parsed = parser.parse({
      text: state.normalization.text || state.message.raw.text,
      locationMentions: state.extraction.locationMentions,
      threatMentions: state.extraction.threatMentions,
      config: contract.config,
      parserVersion: contract.parserVersion,
      outputSchemaVersion: contract.outputSchemaVersion,
    });
    if (parsed.matched) {
      matches.push({ contract, parsed });
    } else if (CONTRACT_SETUP_FAILURES.has(parsed.reason)) {
      state.contract.parserDiagnostics.push(
        `${parsed.reason}:${contract.code}`,
      );
    }
  }
  if (matches.length === 0) {
    applyUnmatched(state, 'no_contract_match');
    return null;
  }
  const topPriority = matches[0].contract.priority;
  const top = matches.filter((item) => item.contract.priority === topPriority);
  if (top.length > 1) {
    applyUnmatched(state, 'ambiguous_parser_priority');
    return null;
  }
  const winner = top[0];
  applyMatch(state, winner.contract, winner.parsed);
  return winner.parsed;
}

function applyUnmatched(state: ProcessingState, reason: string): void {
  if (payloadLooksLikeContract(state.message.raw.rawPayload)) {
    state.contract.parserDiagnostics.push('ignored_client_contract_fields');
  }
  state.contract.matched = false;
  state.contract.validated = false;
  state.contract.kind = InputContractKind.FREE_TEXT;
  state.contract.id = null;
  state.contract.version = null;
  state.contract.matchedDefinitionId = null;
  state.contract.supportsReplySemantics = false;
  state.contract.claims = [];
  state.contract.structureHints = null;
  state.contract.parseResult = null;
  state.contract.parserKey = null;
  state.contract.parserVersion = null;
  state.decision.deterministicFinalizationEligible = false;
  state.decision.deterministicFinalizationReason = reason;
}

/** Whether a parsed contract is complete enough to finalize without the LLM. */
function isValidatedParse(
  contract: AssignedStructureContract,
  parsed: StructureParseResult,
  claims: ResolvedClaim[],
): boolean {
  if (!parsed.matched || !parsed.deterministicFinalizable) {
    return false;
  }
  if (contract.fullMatchRequired && parsed.unconsumedTextLength !== 0) {
    return false;
  }
  // A "no threat here" contract (official alert relay) is complete without
  // claims; every other contract still needs complete claims.
  if (parsed.nonActionable) {
    return claims.length === 0;
  }
  const claimCountOk = contract.supportsMultipleClaims
    ? claims.length >= 1
    : claims.length === 1;
  return claimCountOk && claims.length > 0 && !isIncompleteCurrentParse(claims);
}

function applyMatch(
  state: ProcessingState,
  contract: AssignedStructureContract,
  parsed: StructureParseResult,
): void {
  if (payloadLooksLikeContract(state.message.raw.rawPayload)) {
    state.contract.parserDiagnostics.push('ignored_client_contract_fields');
  }
  const claims = parseResolvedClaims(parsed.claims).filter(shouldPersistClaim);
  const nonActionable = parsed.nonActionable ?? null;
  const validated = isValidatedParse(contract, parsed, claims);
  state.contract.matched = true;
  state.contract.validated = validated;
  state.contract.kind = InputContractKind.TRUSTED_STRUCTURED;
  state.contract.id = contract.code;
  state.contract.version = contract.version;
  state.contract.matchedDefinitionId = contract.definitionId;
  state.contract.supportsReplySemantics = contract.supportsReplySemantics;
  state.contract.parserKey = contract.parserKey;
  state.contract.parserVersion = contract.parserVersion;
  state.contract.unconsumedTextLength = parsed.unconsumedTextLength;
  state.contract.parserDiagnostics = [
    ...state.contract.parserDiagnostics,
    ...parsed.diagnostics,
  ];
  state.contract.claims = validated ? claims : [];
  state.contract.parseResult = parsed;
  state.contract.structureHints = toStructureHints(contract, parsed);
  state.decision.deterministicFinalizationReason = validated
    ? (nonActionable?.reason ?? 'trusted_structured_contract')
    : parsed.reason || 'incomplete_claims';
}

export function applyContractAuditToRawMessage(
  raw: RawMessage,
  state: ProcessingState,
): void {
  raw.inputContractKind = state.contract.kind;
  raw.inputContractId = state.contract.id;
  raw.inputContractVersion = state.contract.version;
  raw.matchedContractDefinitionId = state.contract.matchedDefinitionId;
  raw.contractMatched = state.contract.matched;
  raw.contractValidated = state.contract.validated;
  raw.deterministicFinalizationEligible =
    state.decision.deterministicFinalizationEligible;
  raw.deterministicFinalizationReason =
    state.decision.deterministicFinalizationReason;
  raw.parserDiagnostics = state.contract.parserDiagnostics;
  raw.unconsumedTextLength = state.contract.unconsumedTextLength;
  raw.parserKey = state.contract.parserKey;
  raw.parserVersion = state.contract.parserVersion;
  raw.contractResultSnapshot =
    state.contract.claims.length > 0 ? state.contract.claims : null;
}

function toStructureHints(
  contract: AssignedStructureContract,
  parsed: StructureParseResult,
): StructureHints | null {
  return parseStructureHints({
    contractCode: contract.code,
    contractVersion: contract.version,
    configHash: contract.configHash,
    parserKey: contract.parserKey,
    parserVersion: contract.parserVersion,
    matched: true,
    deterministicFinalizable: parsed.deterministicFinalizable,
    sections: parsed.sections,
    threatMentions: parsed.threatMentions,
    locations: parsed.locations,
    directions: parsed.directions,
    unconsumedTextLength: parsed.unconsumedTextLength,
    diagnostics: parsed.diagnostics.slice(0, 32),
  });
}

export function clearContractAudit(raw: RawMessage): void {
  raw.inputContractKind = InputContractKind.FREE_TEXT;
  raw.inputContractId = null;
  raw.inputContractVersion = null;
  raw.matchedContractDefinitionId = null;
  raw.contractMatched = false;
  raw.contractValidated = false;
  raw.deterministicFinalizationEligible = false;
  raw.deterministicFinalizationReason = 'semantic_edit_rematch';
  raw.parserDiagnostics = null;
  raw.unconsumedTextLength = 0;
  raw.parserKey = null;
  raw.parserVersion = null;
  raw.contractResultSnapshot = null;
}
