import { RegionType } from '../common/enums';
import { ThreatController } from './threat.controller';
import { ThreatEvent } from './entities/threat-event.entity';

const ARCADIA_CITY = 'arcadia-city';
const LAKESHIRE = 'lakeshire';
const HERONSGATE = 'heronsgate';
const SOUTHPORT = 'southport';

const REGIONS = [
  {
    id: ARCADIA_CITY,
    type: RegionType.STATE,
    parentId: 'arcadia',
    threatCoverageParentId: LAKESHIRE,
  },
  {
    id: LAKESHIRE,
    type: RegionType.STATE,
    parentId: 'arcadia',
    threatCoverageParentId: null,
  },
  {
    id: HERONSGATE,
    type: RegionType.COMMUNITY,
    parentId: LAKESHIRE,
    threatCoverageParentId: null,
  },
  { id: SOUTHPORT, type: RegionType.STATE, parentId: 'arcadia' },
];

function event(id: string, overrides: Partial<ThreatEvent>): ThreatEvent {
  return {
    id,
    communityId: null,
    countryId: 'arcadia',
    districtId: null,
    ...overrides,
  } as ThreatEvent;
}

// Riverside (Arcadia City), Willowbank (Lakeshire), a Lakeshire state-wide alert, Southport.
const RIVERSIDE = event('riverside', { stateId: ARCADIA_CITY });
const WILLOWBANK = event('willowbank', {
  stateId: LAKESHIRE,
  communityId: 'willowbank',
});
const LAKESHIRE_ALERT = event('lakeshire-alert', { stateId: LAKESHIRE });
const SOUTHPORT_ALERT = event('southport-alert', { stateId: SOUTHPORT });

/** Like applySelectedRegionEventFilter: the state's events, a city sees its state's state-wide ones. */
function currentFor(regionIds: string[]): ThreatEvent[] {
  return [RIVERSIDE, WILLOWBANK, LAKESHIRE_ALERT, SOUTHPORT_ALERT].filter(
    (item) =>
      regionIds.includes(item.stateId as string) ||
      (item.communityId !== null && regionIds.includes(item.communityId)) ||
      (item.id === LAKESHIRE_ALERT.id && regionIds.includes(ARCADIA_CITY)),
  );
}

function createController() {
  const threats = {
    findCurrent: jest.fn(async (regionIds: string[]) => currentFor(regionIds)),
    toPublicAll: jest.fn(async (items: ThreatEvent[]) =>
      items.map((item) => item.id),
    ),
  };
  const geo = {
    findManyByIds: jest.fn(async (ids: string[]) =>
      REGIONS.filter((region) => ids.includes(region.id)),
    ),
    findCoveredStates: jest.fn(async (parentIds: string[]) =>
      REGIONS.filter(
        (region) =>
          region.type === RegionType.STATE &&
          parentIds.includes(region.threatCoverageParentId as string),
      ),
    ),
  };
  const controller = new ThreatController(threats as never, geo as never);
  return { controller, threats };
}

describe('ThreatController current with the coverage group', () => {
  it('shows Lakeshire community events for Arcadia City', async () => {
    const { controller } = createController();

    const ids = await controller.current({
      stateId: ARCADIA_CITY,
      includeCoverageGroup: true,
    });

    expect([...ids].sort()).toEqual(
      ['willowbank', 'lakeshire-alert', 'riverside'].sort(),
    );
  });

  it('shows Arcadia City events for a Lakeshire community and for the state', async () => {
    const { controller } = createController();

    for (const query of [
      { stateId: LAKESHIRE, communityId: HERONSGATE },
      { stateId: LAKESHIRE },
    ]) {
      const ids = await controller.current({
        ...query,
        includeCoverageGroup: true,
      });
      expect([...ids].sort()).toEqual(
        ['willowbank', 'lakeshire-alert', 'riverside'].sort(),
      );
    }
  });

  it('adds nothing for a state without a coverage group', async () => {
    const { controller, threats } = createController();

    await expect(
      controller.current({ stateId: SOUTHPORT, includeCoverageGroup: true }),
    ).resolves.toEqual(['southport-alert']);
    expect(threats.findCurrent).toHaveBeenCalledTimes(1);
  });

  it('returns only the selected region events without the flag', async () => {
    const { controller, threats } = createController();

    await expect(
      controller.current({ stateId: LAKESHIRE, communityId: HERONSGATE }),
    ).resolves.toEqual(['willowbank', 'lakeshire-alert']);
    expect(threats.findCurrent).toHaveBeenCalledTimes(1);
  });
});
