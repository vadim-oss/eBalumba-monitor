/**
 * Who decided a message, as `GET /insights/pipeline` counts it. A bucket is
 * derived from the stored run (`status`, `message_decision`,
 * `resolution_method`, contract columns), the first matching rule of
 * `PIPELINE_RESOLUTION_RULES` wins.
 */
export enum PipelineResolution {
  DETERMINISTIC = 'DETERMINISTIC',
  CONTRACT = 'CONTRACT',
  LOCAL_RAG = 'LOCAL_RAG',
  LLM = 'LLM',
  AGENT = 'AGENT',
  UNRESOLVED = 'UNRESOLVED',
}

export const PIPELINE_RESOLUTIONS = Object.values(PipelineResolution);

interface ResolutionRule {
  bucket: PipelineResolution;
  /** Human-readable condition, published in the Swagger description. */
  when: string;
  /** The same condition over the run columns (alias `r`); null = otherwise. */
  sql: string | null;
}

/** Ordered: the first rule whose condition holds decides the bucket. */
export const PIPELINE_RESOLUTION_RULES: readonly ResolutionRule[] = [
  {
    bucket: PipelineResolution.UNRESOLVED,
    when: 'status not COMPLETED, or messageDecision UNRESOLVED',
    sql: `r.status <> 'COMPLETED' OR r.message_decision = 'UNRESOLVED'`,
  },
  {
    bucket: PipelineResolution.AGENT,
    when: 'resolutionMethod AGENT',
    sql: `r.resolution_method = 'AGENT'`,
  },
  {
    bucket: PipelineResolution.LLM,
    when: 'resolutionMethod LLM',
    sql: `r.resolution_method = 'LLM'`,
  },
  {
    bucket: PipelineResolution.LOCAL_RAG,
    when: 'resolutionMethod LOCAL_RAG',
    sql: `r.resolution_method = 'LOCAL_RAG'`,
  },
  {
    bucket: PipelineResolution.CONTRACT,
    when: 'resolutionMethod RULE with a matched contract that finalized the message',
    sql: `r.resolution_method = 'RULE' AND r.contract_matched AND r.deterministic_finalization_eligible`,
  },
  {
    bucket: PipelineResolution.DETERMINISTIC,
    when: 'otherwise (DETERMINISTIC claim gate, alias and keyword rules)',
    sql: null,
  },
];

/** `PIPELINE_RESOLUTION_RULES` as one SQL `CASE` over a run row aliased `r`. */
export function pipelineResolutionCaseSql(): string {
  const branches = PIPELINE_RESOLUTION_RULES.map((rule) =>
    rule.sql === null
      ? `ELSE '${rule.bucket}'`
      : `WHEN ${rule.sql} THEN '${rule.bucket}'`,
  );
  return `CASE ${branches.join(' ')} END`;
}

/** One line per rule, for the API description. */
export function pipelineResolutionRulesText(): string {
  return PIPELINE_RESOLUTION_RULES.map(
    (rule, index) => `${index + 1}. ${rule.bucket}: ${rule.when}`,
  ).join('; ');
}
