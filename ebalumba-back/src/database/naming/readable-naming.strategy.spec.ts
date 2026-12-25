import { Table } from 'typeorm';
import {
  boundedIdentifier,
  POSTGRES_MAX_IDENTIFIER_LENGTH,
  ReadableNamingStrategy,
} from './readable-naming.strategy';

describe('ReadableNamingStrategy', () => {
  const naming = new ReadableNamingStrategy();

  it('uses the PostgreSQL naming convention', () => {
    expect(naming.primaryKeyName('signals', ['id'])).toBe('signals_pkey');
    expect(naming.uniqueConstraintName('sources', ['external_id'])).toBe(
      'sources_external_id_key',
    );
    expect(naming.foreignKeyName('signals', ['raw_message_id'])).toBe(
      'signals_raw_message_id_fkey',
    );
    expect(naming.indexName('threat_events', ['state_id', 'status'])).toBe(
      'threat_events_state_id_status_idx',
    );
  });

  it('keeps the declared column order and ignores the schema prefix', () => {
    expect(naming.indexName('public.raw_messages', ['source_id', 'id'])).toBe(
      'raw_messages_source_id_id_idx',
    );
    expect(
      naming.primaryKeyName(new Table({ name: 'public.regions' }), ['id']),
    ).toBe('regions_pkey');
  });

  it('distinguishes partial indexes by a hash of their predicate', () => {
    const plain = naming.indexName('runs', ['raw_message_id']);
    const partial = naming.indexName(
      'runs',
      ['raw_message_id'],
      '"superseded_at" IS NULL',
    );

    expect(partial).toMatch(/^runs_raw_message_id_[0-9a-f]{8}_idx$/);
    expect(partial).not.toBe(plain);
    expect(
      naming.indexName('runs', ['raw_message_id'], '"superseded_at" IS NULL'),
    ).toBe(partial);
  });

  it('names check and exclusion constraints after the table', () => {
    expect(naming.checkConstraintName('signals', '"confidence" >= 0')).toMatch(
      /^signals_[0-9a-f]{8}_check$/,
    );
    expect(
      naming.checkConstraintName('signals', '"kind" IN (1)', true),
    ).toMatch(/^signals_[0-9a-f]{8}_enum_check$/);
    expect(naming.exclusionConstraintName('slots', 'USING gist')).toMatch(
      /^slots_[0-9a-f]{8}_excl$/,
    );
  });

  it('stays within the identifier limit, deterministically and uniquely', () => {
    const columns = ['official_region_code', 'official_alert_type'];
    const name = naming.uniqueConstraintName(
      'threat_official_alert_clears',
      columns,
    );

    expect(name.length).toBeLessThanOrEqual(POSTGRES_MAX_IDENTIFIER_LENGTH);
    expect(name).toMatch(
      /^threat_official_alert_clears_official_region_code_.+_[0-9a-f]{8}$/,
    );
    expect(
      naming.uniqueConstraintName('threat_official_alert_clears', columns),
    ).toBe(name);
    expect(
      naming.uniqueConstraintName('threat_official_alert_clears', [
        'official_region_code',
        'official_alert_level',
      ]),
    ).not.toBe(name);
  });

  it('leaves names within the limit untouched', () => {
    const exact = 'x'.repeat(POSTGRES_MAX_IDENTIFIER_LENGTH);

    expect(boundedIdentifier(exact)).toBe(exact);
    expect(boundedIdentifier(`${exact}y`)).toHaveLength(
      POSTGRES_MAX_IDENTIFIER_LENGTH,
    );
  });
});
