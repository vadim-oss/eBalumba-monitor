import {
  collapseByOriginalMessage,
  originalMessageKey,
} from './message-identity';

function row(
  id: string,
  overrides: {
    rawMessageId?: string;
    originalSourceId?: string | null;
    originalExternalMessageId?: string | null;
    datasetCreatedAt?: Date | string | null;
    updatedAt?: Date | string | null;
  } = {},
) {
  return {
    id,
    rawMessageId: `raw-${id}`,
    originalSourceId: 'source-a',
    originalExternalMessageId: '100',
    datasetCreatedAt: null,
    updatedAt: '2026-01-01 00:00:00+00',
    ...overrides,
  };
}

const retainedIds = (rows: ReturnType<typeof row>[]) =>
  collapseByOriginalMessage(rows)
    .map((item) => item.id)
    .sort();

describe('original message identity', () => {
  it('collapses dataset revisions of one telegram post to the newest winner', () => {
    expect(
      retainedIds([
        row('old', {
          datasetCreatedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
        }),
        row('new', { datasetCreatedAt: '2026-02-01T00:00:00.000Z' }),
      ]),
    ).toEqual(['new']);
  });

  it('keeps different messages and falls back to raw identity', () => {
    expect(
      originalMessageKey({
        originalSourceId: 'a',
        originalExternalMessageId: '1',
        rawMessageId: 'r1',
      }),
    ).not.toBe(
      originalMessageKey({
        originalSourceId: 'a',
        originalExternalMessageId: '2',
        rawMessageId: 'r2',
      }),
    );
    expect(
      originalMessageKey({
        originalSourceId: null,
        originalExternalMessageId: null,
        rawMessageId: 'raw-9',
      }),
    ).toBe('raw:raw-9');
    expect(
      retainedIds([
        row('a', { originalSourceId: null }),
        row('b', { originalExternalMessageId: null }),
      ]),
    ).toEqual(['a', 'b']);
  });

  it('treats empty original ids as present, like SQL IS NOT NULL', () => {
    const empty = { originalSourceId: '', originalExternalMessageId: '' };
    expect(originalMessageKey({ ...empty, rawMessageId: 'r1' })).toBe(
      originalMessageKey({ ...empty, rawMessageId: 'r2' }),
    );
    expect(retainedIds([row('a', empty), row('b', empty)])).toEqual(['b']);
  });

  it('orders dataset_created_at DESC NULLS LAST before updated_at', () => {
    expect(
      retainedIds([
        row('later-update', { updatedAt: '2026-06-01 00:00:00+00' }),
        row('dated', { datasetCreatedAt: '2025-01-01 00:00:00+00' }),
      ]),
    ).toEqual(['dated']);
  });

  it('keeps the sub-millisecond updated_at order of Postgres text', () => {
    expect(
      retainedIds([
        row('z', { updatedAt: '2026-01-01 00:00:00.000001' }),
        row('a', { updatedAt: '2026-01-01 00:00:00.000002' }),
      ]),
    ).toEqual(['a']);
    expect(
      retainedIds([
        row('a', { updatedAt: '2026-01-01 01:00:00.25+01' }),
        row('b', { updatedAt: '2026-01-01 00:00:00.5+00' }),
      ]),
    ).toEqual(['b']);
  });

  it('breaks an equal updated_at by id DESC', () => {
    const same = { updatedAt: '2026-01-01 00:00:00.123456+00' };
    expect(
      retainedIds([row('b', same), row('c', same), row('a', same)]),
    ).toEqual(['c']);
    expect(
      retainedIds([
        row('b', { updatedAt: new Date('2026-01-01T00:00:00.123Z') }),
        row('a', { updatedAt: new Date('2026-01-01T00:00:00.123Z') }),
      ]),
    ).toEqual(['b']);
  });

  it('sorts an unparseable updated_at last', () => {
    expect(
      retainedIds([
        row('z', { updatedAt: 'not a timestamp' }),
        row('a', { updatedAt: '2000-01-01 00:00:00+00' }),
      ]),
    ).toEqual(['a']);
  });
});
