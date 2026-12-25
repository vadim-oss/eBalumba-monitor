import {
  CLOSE_BY_OFFICIAL_ALL_CLEAR_SQL,
  eventMatchesClosingTargets,
  isEligibleOfficialAllClearAge,
} from './official-all-clear';

describe('official all-clear helpers', () => {
  it('matches community events only against community closing targets', () => {
    expect(
      eventMatchesClosingTargets(
        { communityId: 'community-1', stateId: 'state-1' },
        { stateIds: ['state-1'], communityIds: [] },
      ),
    ).toBe(false);
    expect(
      eventMatchesClosingTargets(
        { communityId: 'community-1', stateId: 'state-1' },
        { stateIds: [], communityIds: ['community-1'] },
      ),
    ).toBe(true);
  });

  it('matches state-wide events only against state closing targets', () => {
    expect(
      eventMatchesClosingTargets(
        { communityId: null, stateId: 'state-1' },
        { stateIds: [], communityIds: ['community-1'] },
      ),
    ).toBe(false);
    expect(
      eventMatchesClosingTargets(
        { communityId: null, stateId: 'state-1' },
        { stateIds: ['state-1'], communityIds: ['community-1'] },
      ),
    ).toBe(true);
  });

  it('measures MIN_AGE from lastEvidenceAt', () => {
    const lastEvidenceAt = new Date('2026-01-01T00:00:00.000Z');
    expect(
      isEligibleOfficialAllClearAge(
        lastEvidenceAt,
        300,
        new Date('2026-01-01T00:04:59.000Z'),
      ),
    ).toBe(false);
    expect(
      isEligibleOfficialAllClearAge(
        lastEvidenceAt,
        300,
        new Date('2026-01-01T00:05:00.000Z'),
      ),
    ).toBe(true);
    expect(
      isEligibleOfficialAllClearAge(lastEvidenceAt, 0, lastEvidenceAt),
    ).toBe(true);
  });

  it('compares the enum status as text in the closing SQL', () => {
    // `status = ANY($5::text[])` fails in PostgreSQL with
    // "threat_events_status_enum = text"; unit tests mock the query.
    expect(CLOSE_BY_OFFICIAL_ALL_CLEAR_SQL).toContain(
      'event.status::text = ANY($5::text[])',
    );
  });
});
