import type { Repository } from 'typeorm';
import { SourceType } from '../common/enums';
import { Source } from './entities/source.entity';
import { CURSOR_ADVANCES_CONDITION, SourceService } from './source.service';

const SOURCE_ID = '7d3c2f4e-1b0a-4c8e-9f6d-2a5b8c1e3f70';

function createService() {
  const builder = {
    update: jest.fn(),
    set: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    execute: jest.fn(() => Promise.resolve({ affected: 1 })),
  };
  for (const method of ['update', 'set', 'where', 'andWhere'] as const) {
    builder[method].mockReturnValue(builder);
  }
  const repository = {
    update: jest.fn(() => Promise.resolve({ affected: 1 })),
    createQueryBuilder: jest.fn(() => builder),
  };
  const service = new SourceService(
    repository as unknown as Repository<Source>,
  );
  return { service, repository, builder };
}

describe('SourceService.rememberCursor', () => {
  it('advances a numeric cursor with one conditional update', async () => {
    const { service, repository, builder } = createService();

    await service.rememberCursor(SOURCE_ID, '4711');

    expect(repository.update).not.toHaveBeenCalled();
    expect(builder.update).toHaveBeenCalledWith(Source);
    expect(builder.set).toHaveBeenCalledWith({
      lastExternalMessageId: '4711',
    });
    expect(builder.where).toHaveBeenCalledWith('id = :id', { id: SOURCE_ID });
    expect(builder.andWhere).toHaveBeenCalledWith(CURSOR_ADVANCES_CONDITION, {
      next: 4711,
    });
    expect(builder.execute).toHaveBeenCalledTimes(1);
  });

  it('compares the stored cursor numerically and replaces a non-numeric one', () => {
    expect(CURSOR_ADVANCES_CONDITION).toContain(
      "last_external_message_id ~ '^[0-9]{1,18}$'",
    );
    expect(CURSOR_ADVANCES_CONDITION).toContain(
      'CAST(last_external_message_id AS bigint) < :next',
    );
    expect(CURSOR_ADVANCES_CONDITION).toMatch(/ELSE TRUE END$/);
  });

  it('leaves the cursor alone for a non-numeric id', async () => {
    const { service, repository, builder } = createService();

    await service.rememberCursor(SOURCE_ID, 'msg-abc');
    await service.rememberCursor(SOURCE_ID, '12abc');

    expect(repository.update).not.toHaveBeenCalled();
    expect(builder.execute).not.toHaveBeenCalled();
  });

  it('leaves the cursor alone for zero and negative ids', async () => {
    const { service, repository, builder } = createService();

    await service.rememberCursor(SOURCE_ID, '0');
    await service.rememberCursor(SOURCE_ID, '-5');

    expect(repository.update).not.toHaveBeenCalled();
    expect(builder.execute).not.toHaveBeenCalled();
  });
});

describe('SourceService.findByExternalId', () => {
  it('matches the external id within the given source type only', async () => {
    const findOne = jest.fn(() => Promise.resolve(null));
    const service = new SourceService({
      findOne,
    } as unknown as Repository<Source>);

    await service.findByExternalId(SourceType.HTTP_API, '4711');

    expect(findOne).toHaveBeenCalledWith({
      where: { type: SourceType.HTTP_API, externalId: '4711' },
    });
  });
});
