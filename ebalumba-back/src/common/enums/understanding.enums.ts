/**
 * How the claims of a message were decided. RULE is a trusted structured
 * contract; DETERMINISTIC is free text whose extracted claims passed the
 * deterministic claim gate without RAG or LLM; AGENT is deterministic claims
 * whose top-tier location tie the tool-calling ambiguity agent resolved.
 */
export enum ResolutionMethod {
  RULE = 'RULE',
  DETERMINISTIC = 'DETERMINISTIC',
  ALIAS = 'ALIAS',
  LOCAL_RAG = 'LOCAL_RAG',
  LLM = 'LLM',
  AGENT = 'AGENT',
}

export enum MessageDecision {
  ACTIONABLE = 'ACTIONABLE',
  NON_ACTIONABLE = 'NON_ACTIONABLE',
  UNRESOLVED = 'UNRESOLVED',
}

export enum MessageClass {
  THREAT = 'THREAT',
  INFO = 'INFO',
  WEATHER = 'WEATHER',
  ADVERTISEMENT = 'ADVERTISEMENT',
  NEWS = 'NEWS',
  SITUATION_SUMMARY = 'SITUATION_SUMMARY',
  SERVICE = 'SERVICE',
  OTHER = 'OTHER',
  UNCERTAIN = 'UNCERTAIN',
}

export enum InputContractKind {
  FREE_TEXT = 'FREE_TEXT',
  TRUSTED_STRUCTURED = 'TRUSTED_STRUCTURED',
}

export enum UnknownSemanticRole {
  /** The name of a named hazard system, such as a named storm ("Storm Ada") or a nickname for one. */
  MODEL = 'MODEL',
  THREAT_TERM = 'THREAT_TERM',
  LOCATION = 'LOCATION',
  WEATHER_PHENOMENON = 'WEATHER_PHENOMENON',
  OTHER = 'OTHER',
}

export enum UnderstandingRunStatus {
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  MISSING_REPLY_CONTEXT = 'MISSING_REPLY_CONTEXT',
}

export enum ProcessingPath {
  DETERMINISTIC = 'DETERMINISTIC',
  LOCAL_RAG = 'LOCAL_RAG',
  LLM = 'LLM',
  HYBRID = 'HYBRID',
}

export enum ClaimLocationSource {
  CURRENT = 'CURRENT',
  REPLY = 'REPLY',
  DEFAULT = 'DEFAULT',
}

export enum ClaimContextRelation {
  NONE = 'NONE',
  CONTINUATION = 'CONTINUATION',
  REROUTE = 'REROUTE',
  ADDITIONAL_THREAT = 'ADDITIONAL_THREAT',
}

export enum ClaimRejectionReason {
  INVALID_SCHEMA = 'INVALID_SCHEMA',
  OUTSIDE_ALLOWLIST = 'OUTSIDE_ALLOWLIST',
  SOURCE_MISMATCH = 'SOURCE_MISMATCH',
  ROLE_CONFLICT = 'ROLE_CONFLICT',
  NON_TARGET = 'NON_TARGET',
  LOCATION_NOT_RESOLVED = 'LOCATION_NOT_RESOLVED',
}

export enum UnderstandingDownstreamStage {
  SIGNAL_PERSIST = 'SIGNAL_PERSIST',
  AGGREGATION = 'AGGREGATION',
  SSE = 'SSE',
}

export function isMessageDecision(value: unknown): value is MessageDecision {
  return (
    typeof value === 'string' &&
    (Object.values(MessageDecision) as string[]).includes(value)
  );
}

export function isMessageClass(value: unknown): value is MessageClass {
  return (
    typeof value === 'string' &&
    (Object.values(MessageClass) as string[]).includes(value)
  );
}

export function nonActionableMessageClasses(): MessageClass[] {
  return [
    MessageClass.WEATHER,
    MessageClass.ADVERTISEMENT,
    MessageClass.SERVICE,
  ];
}
