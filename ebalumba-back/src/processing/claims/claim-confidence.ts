/**
 * Confidence values the code assigns to claims and sources. Each claim
 * carries a location, a threat and a relation confidence; the Signal's total
 * confidence is computed from them and the source weight.
 */

/** Source weight of a message whose source has none (no source, or not loaded). */
export const DEFAULT_SOURCE_WEIGHT = 0.5;

/** Location confidence by how specific and how direct the resolved place is. */
export const LOCATION_CONFIDENCE = {
  /** A community or settlement named in the text. */
  NAMED_COMMUNITY: 0.9,
  /** A community the ambiguity agent chose among same-named candidates. */
  AGENT_COMMUNITY: 0.75,
  /** A state named in the text, or chosen by the ambiguity agent. */
  STATE: 0.6,
  /** The country as a whole. */
  COUNTRY: 0.55,
  /** The source's default region when it is a community. */
  DEFAULT_COMMUNITY: 0.5,
  /** The source's default region when it is a state. */
  DEFAULT_STATE: 0.4,
  /** No place resolved. */
  UNRESOLVED: 0.2,
} as const;

/** Threat confidence of a claim, by who linked it and whether it names a known hazard type. */
export const THREAT_CONFIDENCE = {
  /** An LLM claim naming a known hazard type. */
  KNOWN_TYPE: 0.7,
  /** A deterministic claim naming a known hazard type (a detection rule matched it). */
  RULE_KNOWN_TYPE: 0.88,
  /** A claim without a known hazard type. */
  UNKNOWN_TYPE: 0.3,
} as const;

/** Relation confidence of a deterministic threat-place pairing, by pattern. */
export const RELATION_CONFIDENCE = {
  /** One threat with its places, or several threats with one place. */
  EXPLICIT_PAIR: 0.9,
  /** Threat and place mentions alternating one by one. */
  INTERLEAVED_PAIR: 0.85,
  /** A threat scoped to the whole country by its wording. */
  COUNTRY_SCOPE: 0.7,
  /** A threat placed at the source's default region. */
  DEFAULT_REGION: 0.5,
} as const;
