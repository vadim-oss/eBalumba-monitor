import { SourceType } from '../../common/enums';
import { Region } from '../../geo/entities/region.entity';
import { Source } from '../../source/entities/source.entity';
import { loadSourceSeeds, SourceSeed } from './source-seed.loader';
import { SourceSeedService } from './source-seed.service';
import { SeedValidationError } from './seed-validation.error';

jest.mock('./source-seed.loader', () => ({
  ...jest.requireActual<typeof import('./source-seed.loader')>(
    './source-seed.loader',
  ),
  loadSourceSeeds: jest.fn(),
}));

const loadSourceSeedsMock = loadSourceSeeds as jest.MockedFunction<
  typeof loadSourceSeeds
>;

const SEED_DIR = '/seeds';

function sourceSeed(overrides: Partial<SourceSeed>): SourceSeed {
  return {
    externalId: 'northfield-watch',
    name: 'Northfield Watch',
    type: SourceType.HTTP_API,
    kind: 'COMMUNITY',
    trustWeight: 0.6,
    defaultRegionCode: null,
    enabled: true,
    signatures: [],
    ...overrides,
  };
}

function createService(params: {
  existing?: Source[];
  regions?: Region[];
  seeds: SourceSeed[];
}) {
  loadSourceSeedsMock.mockReturnValue(params.seeds);
  const sources = {
    find: jest.fn(async () => params.existing ?? []),
    create: jest.fn((value: Partial<Source>) => value),
    save: jest.fn(async (value: Partial<Source>) => value),
  };
  const regions = {
    findOne: jest.fn(
      async ({ where }: { where: { code: string } }) =>
        (params.regions ?? []).find((region) => region.code === where.code) ??
        null,
    ),
  };
  return {
    service: new SourceSeedService(sources as never, regions as never),
    sources,
  };
}

describe('SourceSeedService', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('inserts only the sources that are not in the table yet', async () => {
    const { service, sources } = createService({
      existing: [
        { externalId: 'northfield-watch', type: SourceType.HTTP_API } as Source,
      ],
      seeds: [
        sourceSeed({}),
        sourceSeed({
          externalId: 'lakeshire-spotters',
          name: 'Lakeshire Spotters',
        }),
      ],
    });

    await expect(service.seed(SEED_DIR)).resolves.toEqual({
      seeds: 2,
      inserted: 1,
    });

    expect(sources.save).toHaveBeenCalledTimes(1);
    expect(sources.save).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: 'lakeshire-spotters' }),
    );
  });

  it('resolves the default region by code and derives isOfficial from the kind', async () => {
    const { service, sources } = createService({
      regions: [{ id: 'region-arcadia', code: 'ARCADIA' } as Region],
      seeds: [
        sourceSeed({
          externalId: 'arcadia-emergency-wire',
          kind: 'OFFICIAL',
          trustWeight: 0.95,
          defaultRegionCode: 'ARCADIA',
        }),
      ],
    });

    await service.seed(SEED_DIR);

    expect(sources.save).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: 'arcadia-emergency-wire',
        isOfficial: true,
        defaultRegionId: 'region-arcadia',
      }),
    );
  });

  it('fails on a default region code that does not exist', async () => {
    const { service } = createService({
      seeds: [sourceSeed({ defaultRegionCode: 'ATLANTIS' })],
    });

    await expect(service.seed(SEED_DIR)).rejects.toThrow(SeedValidationError);
  });
});
