import { BadRequestException, NotFoundException } from '@nestjs/common';
import { LocationMode, RegionType } from '../common/enums';
import { InstallationService } from './installation.service';

const LAKESHIRE = '9b7e1c44-2a6f-4d3b-8e15-0c9a7f2d6b31';
const HARBOUR = 'c2a91f37-5e6d-4f08-b3c4-8d7e1a2b5f69';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const INSTALLATION = '8a3c5e71-1d9b-4c2f-a6e8-3b7d0f4c2e95';

function createService(installation: object | null = null) {
  const installations = {
    create: jest.fn((row: object) => row),
    save: jest.fn((row: object) =>
      Promise.resolve({ id: INSTALLATION, ...row }),
    ),
    findOne: jest.fn().mockResolvedValue(installation),
  };
  const regions = {
    find: jest.fn().mockResolvedValue([
      { id: LAKESHIRE, type: RegionType.STATE },
      { id: HARBOUR, type: RegionType.COMMUNITY },
    ]),
  };
  const preferences = { seedDefaults: jest.fn().mockResolvedValue(undefined) };
  const manager = { getRepository: jest.fn(() => installations) };
  const dataSource = {
    transaction: jest.fn(
      (work: (entityManager: typeof manager) => Promise<unknown>) =>
        work(manager),
    ),
  };
  const service = new InstallationService(
    installations as never,
    regions as never,
    preferences as never,
    dataSource as never,
  );
  return { service, installations, regions, preferences, dataSource };
}

describe('InstallationService region references', () => {
  it('creates an installation whose community and state exist, with its default preferences, in one transaction', async () => {
    const { service, installations, preferences, dataSource } = createService();

    await service.create({ homeCommunityId: HARBOUR, stateId: LAKESHIRE });

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(installations.save).toHaveBeenCalled();
    expect(preferences.seedDefaults).toHaveBeenCalledWith(
      expect.objectContaining({
        getRepository: expect.any(Function) as unknown,
      }),
      INSTALLATION,
    );
  });

  it.each([
    ['an unknown community', { homeCommunityId: UNKNOWN }],
    ['a state given as community', { currentCommunityId: LAKESHIRE }],
    ['a community given as state', { stateId: HARBOUR }],
  ])('rejects %s with 400 before writing', async (_case, input) => {
    const { service, installations } = createService();

    await expect(service.create(input)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(installations.save).not.toHaveBeenCalled();
  });

  it('rejects an unknown community on a location update', async () => {
    const { service, installations } = createService({
      id: INSTALLATION,
      locationMode: LocationMode.MANUAL,
    });

    await expect(
      service.updateLocation(INSTALLATION, { currentCommunityId: UNKNOWN }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(installations.save).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown installation', async () => {
    const { service } = createService(null);

    await expect(
      service.updateLocation(INSTALLATION, { currentCommunityId: HARBOUR }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('allows clearing the communities and the state without a region lookup', async () => {
    const { service, regions, installations } = createService({
      id: INSTALLATION,
      stateId: LAKESHIRE,
    });

    await service.updateLocation(INSTALLATION, {
      homeCommunityId: null,
      currentCommunityId: null,
      stateId: null,
    });

    expect(regions.find).not.toHaveBeenCalled();
    expect(installations.save).toHaveBeenCalledWith(
      expect.objectContaining({ stateId: null }),
    );
  });
});
