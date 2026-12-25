import { firstMatchingRule, type RuleTable } from '../rule-table';

export interface RuleCase<Context, Result> {
  /** Id of the rule this case must select. */
  rule: string;
  name: string;
  context: Context;
  expected: Result;
}

/**
 * Table-driven spec for a rule table: every case must be decided by the rule
 * it names and produce `expected`, and every rule id of the table must have
 * at least one case, so a new rule without a test fails the suite.
 */
export function describeRuleTable<Context, Result>(
  title: string,
  table: RuleTable<Context, Result>,
  cases: Array<RuleCase<Context, Result>>,
): void {
  describe(title, () => {
    it('has a case for every rule and no case for an unknown rule', () => {
      const tableIds = table.map((rule) => rule.id);
      const caseIds = [...new Set(cases.map((item) => item.rule))];
      expect([...caseIds].sort()).toEqual([...tableIds].sort());
    });

    it('has unique rule ids', () => {
      const tableIds = table.map((rule) => rule.id);
      expect(new Set(tableIds).size).toBe(tableIds.length);
    });

    it.each(cases.map((item) => [item.rule, item.name, item] as const))(
      '%s: %s',
      (_rule, _name, item) => {
        const matched = firstMatchingRule(table, item.context);
        expect(matched?.id).toBe(item.rule);
        expect(matched?.apply(item.context)).toEqual(item.expected);
      },
    );
  });
}
