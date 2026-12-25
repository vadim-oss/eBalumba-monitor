import { compileNamedSql, NamedSqlError, SqlQueryBuilder } from './named-sql';

describe('compileNamedSql', () => {
  it('numbers parameters by first use and binds their values in that order', () => {
    expect(
      compileNamedSql('SELECT * FROM t WHERE a = :alpha AND b = :beta', {
        beta: 2,
        alpha: 1,
      }),
    ).toEqual({
      text: 'SELECT * FROM t WHERE a = $1 AND b = $2',
      values: [1, 2],
    });
  });

  it('binds a name used twice once and reuses its position', () => {
    expect(
      compileNamedSql(
        'SELECT 1 - (e <=> :v::vector), e <=> :v::vector LIMIT :k',
        {
          v: '[1,0]',
          k: 5,
        },
      ),
    ).toEqual({
      text: 'SELECT 1 - (e <=> $1::vector), e <=> $1::vector LIMIT $2',
      values: ['[1,0]', 5],
    });
  });

  it('leaves casts, quoted literals and quoted identifiers untouched', () => {
    const sql = `SELECT 'o:' || x::text, 'it''s :quoted', "col:name" FROM t WHERE y = ANY(:ys::text[])`;
    expect(compileNamedSql(sql, { ys: ['a'] })).toEqual({
      text: `SELECT 'o:' || x::text, 'it''s :quoted', "col:name" FROM t WHERE y = ANY($1::text[])`,
      values: [['a']],
    });
  });

  it('keeps null and array values as given', () => {
    expect(
      compileNamedSql(
        'WHERE (:id::uuid IS NULL OR id <> :id::uuid) AND s = ANY(:list)',
        {
          id: null,
          list: [1, 2],
        },
      ).values,
    ).toEqual([null, [1, 2]]);
  });

  it('rejects a placeholder without a value', () => {
    expect(() => compileNamedSql('WHERE a = :missing', {})).toThrow(
      new NamedSqlError('Missing SQL parameter :missing'),
    );
  });

  it('rejects a value that no placeholder uses', () => {
    expect(() => compileNamedSql('WHERE a = :a', { a: 1, typo: 2 })).toThrow(
      new NamedSqlError('Unused SQL parameters: typo'),
    );
  });

  it('rejects an unterminated quote', () => {
    expect(() => compileNamedSql("WHERE a = 'open", {})).toThrow(NamedSqlError);
  });
});

describe('SqlQueryBuilder', () => {
  it('builds CTEs in declaration order over one shared parameter set', () => {
    const query = new SqlQueryBuilder()
      .with('eligible', 'SELECT * FROM t WHERE status = :status')
      .with('vector_ranked', 'SELECT * FROM eligible ORDER BY d LIMIT :topK')
      .with(
        'lexical_ranked',
        'SELECT * FROM eligible WHERE txt % :q LIMIT :topK',
      )
      .build(
        'SELECT * FROM vector_ranked UNION ALL SELECT * FROM lexical_ranked',
        { status: 'VERIFIED', topK: 10, q: 'storm' },
      );

    expect(query.text).toBe(
      [
        'WITH eligible AS (',
        'SELECT * FROM t WHERE status = $1',
        '),',
        'vector_ranked AS (',
        'SELECT * FROM eligible ORDER BY d LIMIT $2',
        '),',
        'lexical_ranked AS (',
        'SELECT * FROM eligible WHERE txt % $3 LIMIT $2',
        ')',
        'SELECT * FROM vector_ranked UNION ALL SELECT * FROM lexical_ranked',
      ].join('\n'),
    );
    expect(query.values).toEqual(['VERIFIED', 10, 'storm']);
  });

  it('builds a plain select without a WITH clause', () => {
    expect(new SqlQueryBuilder().build(' SELECT :a ', { a: 1 })).toEqual({
      text: 'SELECT $1',
      values: [1],
    });
  });

  it('marks a CTE AS MATERIALIZED on request', () => {
    const query = new SqlQueryBuilder()
      .with('matches', 'SELECT id FROM t WHERE x % :q', { materialized: true })
      .with('plain', 'SELECT id FROM matches')
      .build('SELECT * FROM plain', { q: 'text' });
    expect(query.text).toBe(
      'WITH matches AS MATERIALIZED (\nSELECT id FROM t WHERE x % $1\n),\nplain AS (\nSELECT id FROM matches\n)\nSELECT * FROM plain',
    );
    expect(query.values).toEqual(['text']);
  });

  it('rejects a duplicate CTE name', () => {
    expect(() =>
      new SqlQueryBuilder().with('a', 'SELECT 1').with('a', 'SELECT 2'),
    ).toThrow(new NamedSqlError('Duplicate CTE a'));
  });
});
