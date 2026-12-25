import { SourceType } from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { Source } from '../../source/entities/source.entity';
import { ProcessingState } from '../state/processing-state';
import { MessageStructureMatchingService } from './message-structure-matching.service';

function createService() {
  const bindings = { find: jest.fn(async () => []) };
  return {
    service: new MessageStructureMatchingService(bindings as never),
    bindings,
  };
}

function source(type: SourceType, isOfficial: boolean): Source {
  return {
    id: 'source-1',
    type,
    isOfficial,
    externalId: 'arcadia-emergency-wire',
  } as Source;
}

function state(): ProcessingState {
  return new ProcessingState({
    id: 'raw-1',
    text: 'ALERT | Northfield | STORM_TORNADO | ACTIVE',
  } as RawMessage);
}

describe('MessageStructureMatchingService', () => {
  it.each([SourceType.HTTP_API, SourceType.TELEGRAM])(
    'looks up the contracts bound to an official %s source',
    async (type) => {
      const { service, bindings } = createService();

      await service.match(state(), source(type, true));

      expect(bindings.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { sourceId: 'source-1', enabled: true },
        }),
      );
    },
  );

  it('skips unofficial sources', async () => {
    const { service, bindings } = createService();
    const current = state();

    await service.match(current, source(SourceType.HTTP_API, false));

    expect(bindings.find).not.toHaveBeenCalled();
    expect(current.decision.deterministicFinalizationReason).toBe(
      'not_official',
    );
  });

  it('skips mock sources even when flagged official', async () => {
    const { service, bindings } = createService();
    const current = state();

    await service.match(current, source(SourceType.DATASET, true));

    expect(bindings.find).not.toHaveBeenCalled();
    expect(current.decision.deterministicFinalizationReason).toBe(
      'mock_source',
    );
  });
});
