import {
  PipelineResolution,
  PIPELINE_RESOLUTIONS,
  PIPELINE_RESOLUTION_RULES,
  pipelineResolutionCaseSql,
  pipelineResolutionRulesText,
} from './pipeline-resolution';

describe('pipeline resolution mapping', () => {
  it('has one rule per bucket, unresolved first and a final catch-all', () => {
    const buckets = PIPELINE_RESOLUTION_RULES.map((rule) => rule.bucket);

    expect([...buckets].sort()).toEqual([...PIPELINE_RESOLUTIONS].sort());
    expect(buckets[0]).toBe(PipelineResolution.UNRESOLVED);
    expect(PIPELINE_RESOLUTION_RULES.at(-1)?.sql).toBeNull();
    expect(
      PIPELINE_RESOLUTION_RULES.slice(0, -1).every((rule) => rule.sql),
    ).toBe(true);
  });

  it('renders the rules in order as one CASE expression', () => {
    const sql = pipelineResolutionCaseSql();

    expect(
      sql.startsWith(
        `CASE WHEN r.status <> 'COMPLETED' OR r.message_decision = 'UNRESOLVED' THEN 'UNRESOLVED'`,
      ),
    ).toBe(true);
    expect(sql.indexOf("'UNRESOLVED'")).toBeLessThan(sql.indexOf("'AGENT'"));
    expect(sql.endsWith(`ELSE 'DETERMINISTIC' END`)).toBe(true);
  });

  it('describes every rule for the API documentation', () => {
    const text = pipelineResolutionRulesText();

    for (const rule of PIPELINE_RESOLUTION_RULES) {
      expect(text).toContain(`${rule.bucket}: ${rule.when}`);
    }
  });
});
