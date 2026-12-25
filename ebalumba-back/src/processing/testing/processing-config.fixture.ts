import type { AppConfig } from '../../common/config/app-config.service';

function processingConfig(
  deterministicFinalizeEnabled: boolean,
  aiEnabled = false,
): AppConfig {
  return {
    ai: { enabled: () => aiEnabled },
    processing: {
      deterministicFinalizeEnabled: () => deterministicFinalizeEnabled,
    },
  } as unknown as AppConfig;
}

/** AppConfig for node specs with the deterministic claim gate on (the default) and AI off. */
export const DETERMINISTIC_FINALIZE_ON = processingConfig(true);

/** The gate on and AI on: a top-tier tie alone sends the claims to the ambiguity agent. */
export const DETERMINISTIC_FINALIZE_ON_AI_ON = processingConfig(true, true);

/** AppConfig for node specs with PROCESSING_DETERMINISTIC_FINALIZE_ENABLED=false. */
export const DETERMINISTIC_FINALIZE_OFF = processingConfig(false);
