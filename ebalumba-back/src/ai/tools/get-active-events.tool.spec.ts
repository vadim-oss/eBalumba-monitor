import type { Repository } from 'typeorm';
import { ThreatScope, ThreatType } from '../../common/enums';
import type { Region } from '../../geo/entities/region.entity';
import type { ThreatEvent } from '../../threat/entities/threat-event.entity';
import type { ThreatService } from '../../threat/threat.service';
import {
  GetActiveEventsInput,
  GetActiveEventsTool,
} from './get-active-events.tool';
import {
  WESTHAVEN,
  WESTMOOR,
  WESTMOOR_DISTRICT,
  regionFinder,
} from './testing/region-fixtures';

const PUBLISHED_AT = new Date('2026-10-01T09:30:00Z');
const CONTEXT = {
  rawMessageId: 'raw-1',
  sourceId: 'source-1',
  publishedAt: PUBLISHED_AT,
};

function toolWith(events: Partial<ThreatEvent>[]) {
  const findActiveAt = jest.fn(async (regionIds: string[], at: Date) => {
    void regionIds;
    void at;
    return events;
  });
  const tool = new GetActiveEventsTool(
    { findActiveAt } as unknown as ThreatService,
    { find: regionFinder() } as unknown as Repository<Region>,
  );
  return { tool, findActiveAt };
}

describe('GetActiveEventsTool', () => {
  it('summarises active events with region names', async () => {
    const { tool, findActiveAt } = toolWith([
      {
        threatType: ThreatType.WILDFIRE,
        scopeType: ThreatScope.COMMUNITY,
        stateId: WESTHAVEN.id,
        districtId: WESTMOOR_DISTRICT.id,
        communityId: WESTMOOR.id,
        movementDirection: null,
        startedAt: new Date('2026-10-01T09:00:00Z'),
        lastEvidenceAt: new Date('2026-10-01T10:00:00Z'),
      },
    ]);

    await expect(
      tool.execute({ regionIds: [WESTMOOR.id] }, CONTEXT),
    ).resolves.toEqual([
      {
        threatType: ThreatType.WILDFIRE,
        scope: ThreatScope.COMMUNITY,
        stateName: 'Westhaven',
        districtName: 'Westmoor District',
        communityName: 'Westmoor',
        communityId: WESTMOOR.id,
        movementDirection: null,
        startedAt: '2026-10-01T09:00:00.000Z',
        lastEvidenceAt: '2026-10-01T10:00:00.000Z',
      },
    ]);
    expect(findActiveAt).toHaveBeenCalledWith([WESTMOOR.id], PUBLISHED_AT);
  });

  it('asks for every active event without a filter and caps the rows', async () => {
    const event: Partial<ThreatEvent> = {
      threatType: ThreatType.STORM,
      scopeType: ThreatScope.COUNTRY,
      stateId: null,
      districtId: null,
      communityId: null,
      movementDirection: null,
      startedAt: new Date('2026-10-01T09:00:00Z'),
      lastEvidenceAt: new Date('2026-10-01T09:00:00Z'),
    };
    const { tool, findActiveAt } = toolWith(
      Array.from({ length: 15 }, () => event),
    );
    await expect(tool.execute({}, CONTEXT)).resolves.toHaveLength(10);
    expect(findActiveAt).toHaveBeenCalledWith([], PUBLISHED_AT);
    expect(tool.asTool(CONTEXT).name).toBe('get_active_events');
  });

  it('asks for the events active at the message time, not now', async () => {
    const { tool, findActiveAt } = toolWith([]);
    await tool.asTool(CONTEXT).invoke({ regionIds: [WESTMOOR.id] });
    expect(findActiveAt).toHaveBeenCalledWith([WESTMOOR.id], PUBLISHED_AT);
  });

  it('accepts only UUID region ids', () => {
    expect(
      GetActiveEventsInput.safeParse({ regionIds: ['WESTMOOR'] }).success,
    ).toBe(false);
  });
});
