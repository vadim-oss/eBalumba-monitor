import { SignalService } from '../signal.service';

/**
 * Builds a {@link SignalService} over an in-memory signal repository stub.
 * The stub gets a `manager.transaction` that hands the same stub back, and
 * the region repository defaults to one that knows no regions, so the
 * service runs its production path without a database.
 */
export function signalServiceOver(
  signalRepo: object,
  regionRepo: object = { find: async () => [] },
): SignalService {
  const repo = {
    ...signalRepo,
    manager: {
      transaction: <T>(
        work: (trx: { getRepository: () => object }) => Promise<T>,
      ): Promise<T> => work({ getRepository: () => repo }),
    },
  };
  return new SignalService(repo as never, regionRepo as never);
}
