import {
  applyFirstMatchingRule,
  firstMatchingRule,
  type RuleTable,
} from './rule-table';

const SIGN_RULES: RuleTable<number, string> = [
  { id: 'negative', test: (value) => value < 0, apply: () => 'negative' },
  { id: 'zero', test: (value) => value === 0, apply: () => 'zero' },
  {
    id: 'small',
    test: (value) => value < 10,
    apply: (value) => `small ${value}`,
  },
];

describe('rule table', () => {
  it('returns the first rule whose test passes', () => {
    expect(firstMatchingRule(SIGN_RULES, -1)?.id).toBe('negative');
    expect(firstMatchingRule(SIGN_RULES, 0)?.id).toBe('zero');
    expect(applyFirstMatchingRule(SIGN_RULES, 3)).toBe('small 3');
  });

  it('does not test rules after the first match', () => {
    const later = jest.fn(() => true);
    const table: RuleTable<number, string> = [
      { id: 'first', test: () => true, apply: () => 'first' },
      { id: 'second', test: later, apply: () => 'second' },
    ];
    expect(applyFirstMatchingRule(table, 1)).toBe('first');
    expect(later).not.toHaveBeenCalled();
  });

  it('returns null, or throws when applying, if no rule matches', () => {
    expect(firstMatchingRule(SIGN_RULES, 42)).toBeNull();
    expect(() => applyFirstMatchingRule(SIGN_RULES, 42)).toThrow(
      'No rule matched in table [negative, zero, small]',
    );
  });
});
