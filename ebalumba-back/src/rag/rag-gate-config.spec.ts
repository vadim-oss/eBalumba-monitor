import type { AppConfig } from '../common/config/app-config.service';
import {
  ragGateConfigFrom,
  ragGateConfigFromApp,
  ragGateConfigHash,
} from './rag-gate-config';

describe('RAG gate config hash', () => {
  it('changes when the threshold changes so a new evaluation can be stored', () => {
    const left = ragGateConfigHash(
      ragGateConfigFrom({
        similarityThreshold: 0.95,
        minVerifiedNeighbors: 3,
        minSkeletonAgreement: 1,
        topK: 5,
      }),
    );
    const right = ragGateConfigHash(
      ragGateConfigFrom({
        similarityThreshold: 0.99,
        minVerifiedNeighbors: 3,
        minSkeletonAgreement: 1,
        topK: 5,
      }),
    );
    expect(left).not.toBe(right);
  });

  it('builds the app gate from every setting, including the ignore gate', () => {
    const app = {
      rag: {
        vectorAutoResolveThreshold: () => 0.95,
        minVerifiedNeighbors: () => 3,
        minSkeletonAgreement: () => 1,
        topK: () => 5,
        retrievalMode: () => 'vector' as const,
        vectorAutoIgnoreThreshold: () => 0.98,
        autoIgnoreMinVerifiedNeighbors: () => 4,
        autoIgnoreMinClassAgreement: () => 2,
      },
    } as unknown as AppConfig;
    const explicit = ragGateConfigFrom({
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      topK: 5,
      ignoreSimilarityThreshold: 0.98,
      ignoreMinVerifiedNeighbors: 4,
      ignoreMinClassAgreement: 2,
    });
    expect(ragGateConfigFromApp(app)).toEqual(explicit);
    expect(ragGateConfigHash(ragGateConfigFromApp(app))).toBe(
      ragGateConfigHash(explicit),
    );
  });
});
