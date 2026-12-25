import { ThreatStatus } from '../common/enums';
import { CURRENT_LIMIT, ThreatService } from './threat.service';

describe('ThreatService coverage filter', () => {
  it('applies the selected-region filter to current and history queries', async () => {
    const andWhere = jest.fn().mockReturnThis();
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere,
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => []),
    };
    const events = {
      find: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
    };
    const service = new ThreatService(events as never, {} as never);

    await service.findCurrent(['arcadia-city']);
    await service.findHistory(['arcadia-city']);

    expect(andWhere).toHaveBeenCalledTimes(2);
    for (const [, params] of andWhere.mock.calls as Array<
      [string, { regionIds: string[] }]
    >) {
      expect(params.regionIds).toEqual(['arcadia-city']);
      expect(params.regionIds).not.toContain('lakeshire');
    }
  });

  it('does not region-filter current events when no region is selected', async () => {
    const events = {
      find: jest.fn(async () => []),
      createQueryBuilder: jest.fn(),
    };
    const service = new ThreatService(events as never, {} as never);
    await service.findCurrent([]);
    expect(events.find).toHaveBeenCalledWith({
      where: { status: ThreatStatus.ACTIVE },
      order: { lastEvidenceAt: 'DESC' },
      take: CURRENT_LIMIT,
    });
    expect(events.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('current queries only ACTIVE events', async () => {
    const events = {
      find: jest.fn(async () => []),
      createQueryBuilder: jest.fn(),
    };
    const service = new ThreatService(events as never, {} as never);
    await service.findCurrent([]);
    expect(events.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: ThreatStatus.ACTIVE },
      }),
    );
  });

  it('puts a district event without a community at the district center', async () => {
    const service = new ThreatService({} as never, {} as never);
    const center = { type: 'Point' as const, coordinates: [-27.5, 46.9] };
    const regions = [
      { id: 'district-northgate', name: 'Northgate District', center },
      {
        id: 'community-1',
        name: 'Riverton',
        centerName: 'Riverton Centre',
        center: { type: 'Point', coordinates: [1, 2] },
      },
    ] as never;
    const base = {
      id: 'event-1',
      threatType: 'STORM_WIND',
      stateId: 'state-northfield',
      districtId: 'district-northgate',
    };

    const districtEvent = service.toPublic(
      { ...base, communityId: null } as never,
      regions,
      new Map(),
    );
    const communityEvent = service.toPublic(
      { ...base, communityId: 'community-1' } as never,
      regions,
      new Map(),
    );

    expect(districtEvent.region).toMatchObject({
      districtId: 'district-northgate',
      districtName: 'Northgate District',
    });
    expect(districtEvent.markerPoint).toEqual(center);
    expect(communityEvent.markerPoint).toBeNull();
    expect(communityEvent.region).toMatchObject({
      communityName: 'Riverton',
      communityCenterName: 'Riverton Centre',
    });
    expect(districtEvent.region.communityCenterName).toBeNull();
  });

  it('puts an Arcadia City event at the city center but leaves a state event without a marker', async () => {
    const service = new ThreatService({} as never, {} as never);
    const cityCenter = { type: 'Point' as const, coordinates: [-23.5, 44.4] };
    const regions = [
      {
        id: 'arcadia-city',
        name: 'Arcadia City',
        threatCoverageParentId: 'lakeshire',
        center: cityCenter,
      },
      {
        id: 'lakeshire',
        name: 'Lakeshire',
        threatCoverageParentId: null,
        center: { type: 'Point', coordinates: [-25.5, 44.2] },
      },
    ] as never;
    const base = {
      id: 'event-1',
      threatType: 'FLOOD_FLASH',
      communityId: null,
      districtId: null,
    };

    const city = service.toPublic(
      { ...base, stateId: 'arcadia-city' } as never,
      regions,
      new Map(),
    );
    const stateEvent = service.toPublic(
      { ...base, stateId: 'lakeshire' } as never,
      regions,
      new Map(),
    );

    expect(city.markerPoint).toEqual(cityCenter);
    expect(stateEvent.markerPoint).toBeNull();
  });

  it('shows an event with its catalogue display and notification sound class', async () => {
    const catalogue = {
      id: 'STORM_TORNADO',
      displayName: 'Tornado',
      icon: 'tornado',
      mapColor: '#16A085',
      speechLabel: 'tornado',
      defaultSound: 'hazard_alarm',
    };
    const known = new ThreatService(
      {} as never,
      { find: jest.fn(async () => [catalogue]) } as never,
    );
    const unknown = new ThreatService(
      {} as never,
      { find: jest.fn(async () => []) } as never,
    );
    const event = {
      id: 'event-1',
      threatType: 'STORM_TORNADO',
      stateId: 'lakeshire',
      communityId: null,
    } as never;

    const [knownDto] = await known.toPublicAll([event], []);
    const [unknownDto] = await unknown.toPublicAll([event], []);
    expect(knownDto?.display).toEqual({
      title: 'Tornado',
      icon: 'tornado',
      color: '#16A085',
      speechLabel: 'tornado',
      sound: 'hazard_alarm',
    });
    expect(unknownDto?.display).toMatchObject({
      title: 'STORM_TORNADO',
      sound: 'hazard_alert',
    });
  });

  it('history does not exclude STALE events', async () => {
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => [{ status: ThreatStatus.STALE }]),
    };
    const events = {
      find: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
    };
    const service = new ThreatService(events as never, {} as never);
    const history = await service.findHistory([]);
    expect(qb.where).not.toHaveBeenCalled();
    expect(history).toEqual([{ status: ThreatStatus.STALE }]);
  });
});

describe('ThreatService.listTypeConfigs', () => {
  it('lists the hazard type catalog with the most severe types first', async () => {
    const find = jest.fn().mockResolvedValue([]);
    const service = new ThreatService({} as never, { find } as never);

    await service.listTypeConfigs();

    expect(find).toHaveBeenCalledWith({ order: { severity: 'DESC' } });
  });
});
