/**
 * Ordered decision table (Chain of Responsibility expressed as data): each
 * rule has a stable id, a `test` on the context and an `apply` that builds
 * the result. The first rule whose `test` passes decides; later rules are
 * not consulted. Tables keep the decision readable top to bottom and let
 * specs check every rule on its own by id.
 */
export interface Rule<Context, Result> {
  readonly id: string;
  test(context: Context): boolean;
  apply(context: Context): Result;
}

export type RuleTable<Context, Result> = ReadonlyArray<Rule<Context, Result>>;

export function firstMatchingRule<Context, Result>(
  rules: RuleTable<Context, Result>,
  context: Context,
): Rule<Context, Result> | null {
  return rules.find((rule) => rule.test(context)) ?? null;
}

/**
 * Applies the first matching rule. Tables passed here end with a catch-all
 * rule; an exhausted table is a programming error.
 */
export function applyFirstMatchingRule<Context, Result>(
  rules: RuleTable<Context, Result>,
  context: Context,
): Result {
  const rule = firstMatchingRule(rules, context);
  if (!rule) {
    throw new Error(
      `No rule matched in table [${rules.map((item) => item.id).join(', ')}]`,
    );
  }
  return rule.apply(context);
}
