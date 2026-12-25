import { randomUUID } from 'crypto';
import {
  LocationMentionRole,
  SignalKind,
  SourceType,
  ThreatType,
} from '../../common/enums';
import type { ProcessingState } from '../../processing/state/processing-state';
import { seededCorpusPlanContext } from './testing/seeded-corpus-context';

/**
 * The deterministic front of the understanding graph over seeded Arcadia:
 * route roles and informational windows as live processing reads them.
 */
describe('CorpusUnderstanding (seeded Arcadia)', () => {
  const understanding = seededCorpusPlanContext().understanding;

  function understand(
    text: string,
    publishedAt = '2026-09-03T11:02:00.000Z',
  ): Promise<ProcessingState> {
    return understanding.understand({
      rawMessageId: randomUUID(),
      datasetSourceId: 'spec-source',
      externalMessageId: randomUUID(),
      replyToExternalMessageId: null,
      text,
      publishedAt: new Date(publishedAt),
      source: {
        externalId: 'lakeshire-spotters',
        type: SourceType.HTTP_API,
        trustWeight: 0.55,
        isOfficial: false,
        defaultRegionId: 'LAKESHIRE',
      },
    });
  }

  function rolesOf(state: ProcessingState): Record<string, unknown> {
    return Object.fromEntries(
      state.extraction.locationMentions.map((mention) => [
        mention.normalizedPhrase,
        mention.role,
      ]),
    );
  }

  it.each([
    'storm cell moving from Westhaven toward Lakeshire via Highmoor',
    'Storm cell moving from Westhaven via Highmoor toward Lakeshire',
    'Storm cell moving toward Lakeshire from Westhaven via Highmoor',
    'Storm cell moving via Highmoor from Westhaven toward Lakeshire',
    'Storm cell heading to Lakeshire through Highmoor',
    'Storm cell out of Westhaven past Highmoor to Lakeshire',
    'Storm cell moving from Westhaven across Highmoor to Lakeshire',
  ])('finalizes one STORM claim at Lakeshire for "%s"', async (text) => {
    const state = await understand(text);
    expect(rolesOf(state)).toEqual(
      expect.objectContaining({
        highmoor: LocationMentionRole.VIA,
        lakeshire: LocationMentionRole.TARGET,
      }),
    );
    if (text.toLowerCase().includes('westhaven')) {
      expect(rolesOf(state).westhaven).toBe(LocationMentionRole.ORIGIN);
    }
    expect(state.claims.resolved).toHaveLength(1);
    expect(state.claims.resolved[0]).toMatchObject({
      kind: SignalKind.THREAT,
      threatType: ThreatType.STORM,
      location: { stateId: 'LAKESHIRE' },
      locationMention: { role: LocationMentionRole.TARGET },
    });
  });

  it('reads "across <state>" as the affected area', async () => {
    const state = await understand('Storms across Northfield');
    expect(rolesOf(state)).toEqual({ northfield: LocationMentionRole.TARGET });
    expect(state.claims.resolved).toHaveLength(1);
    expect(state.claims.resolved[0]).toMatchObject({
      location: { stateId: 'NORTHFIELD' },
    });
  });

  it('carries the advisory window on the deterministic INFO hint', async () => {
    const state = await understand(
      'Weather service issued an advisory for Lakeshire for the next 6 hours',
    );
    expect(state.extraction.infoWindow).toEqual({
      earliestMinutes: 0,
      latestMinutes: 360,
    });
    expect(state.claims.hints).toEqual([
      expect.objectContaining({
        kind: SignalKind.INFO,
        earliestMinutes: 0,
        latestMinutes: 360,
      }),
    ]);
  });

  it('carries a named-period window relative to the publication time', async () => {
    const state = await understand(
      'Weather service issued an advisory for Highmoor through tonight',
      '2026-09-03T17:12:00.000Z',
    );
    expect(state.claims.hints).toEqual([
      expect.objectContaining({ earliestMinutes: 0, latestMinutes: 768 }),
    ]);
  });

  it('leaves the window empty when the advisory states none', async () => {
    const state = await understand(
      'Weather service issued an advisory for Lakeshire',
    );
    expect(state.extraction.infoWindow).toBeNull();
    expect(state.claims.hints).toEqual([
      expect.objectContaining({ earliestMinutes: null, latestMinutes: null }),
    ]);
  });
});
