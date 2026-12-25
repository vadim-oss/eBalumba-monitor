import { ClaimLocationSource } from '../../common/enums';
import {
  CLAIM_TRANSFER_STRATEGIES,
  claimTransferStrategyFor,
} from './claim-transfer-strategies';

describe('claim transfer strategy selection', () => {
  it.each(Object.values(ClaimLocationSource))(
    'has a strategy for %s whose source matches',
    (source) => {
      expect(claimTransferStrategyFor(source)?.source).toBe(source);
      expect(CLAIM_TRANSFER_STRATEGIES[source].source).toBe(source);
    },
  );

  it('has no strategy for a source outside the enum', () => {
    expect(
      claimTransferStrategyFor('ELSEWHERE' as ClaimLocationSource),
    ).toBeNull();
  });
});
