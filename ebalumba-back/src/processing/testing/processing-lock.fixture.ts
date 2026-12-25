import type { AppConfig } from '../../common/config/app-config.service';
import {
  RawMessageProcessingLock,
  type ProcessingLockPool,
} from '../raw-message-processing-lock';

/**
 * A processing lock for specs: over the given stub `lockPool`, otherwise
 * in-process only; unbounded concurrency unless `maxConcurrent` caps it.
 */
export function buildProcessingLockForSpecs(
  options: {
    lockPool?: ProcessingLockPool;
    maxConcurrent?: number;
  } = {},
): RawMessageProcessingLock {
  const maxConcurrent = options.maxConcurrent ?? Number.POSITIVE_INFINITY;
  const appConfig = {
    processing: { maxConcurrent: () => maxConcurrent },
  } as unknown as AppConfig;
  return new RawMessageProcessingLock(appConfig, options.lockPool ?? null);
}
