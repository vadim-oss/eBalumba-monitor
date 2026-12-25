import { mentionedAdminUnits } from '../../geo/location-alias-index';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import { compactLocationHit } from '../../processing/location-resolution';
import { toLlmReplyContextChain } from '../../processing/reply-context-chain';
import type { ProcessingState } from '../../processing/state/processing-state';
import type { AmbiguityResolutionInput } from '../prompts/ambiguity-resolution.prompt';

/** The ambiguity prompt input of a message and one candidate group. */
export function ambiguityInputOf(
  state: ProcessingState,
  candidates: IndexedLocationPhrase[],
): AmbiguityResolutionInput {
  return buildAmbiguityInput(
    state.message.raw.text,
    state.message.defaultRegionId,
    mentionedAdminUnits(state.normalization.text, candidates),
    candidates.map((item) => ({
      ...compactLocationHit(item),
      regionName: item.region.name,
      stateName: item.state?.name ?? null,
      districtName: item.region.districtName,
    })),
    toLlmReplyContextChain(state.reply.chain),
  );
}

export function buildAmbiguityInput(
  messageText: string,
  defaultRegionId: string | null,
  mentioned: { stateNames: string[]; districtNames: string[] },
  candidates: AmbiguityResolutionInput['candidates'],
  replyContextChain: AmbiguityResolutionInput['replyContextChain'] = [],
): AmbiguityResolutionInput {
  return {
    currentMessage: { text: messageText },
    replyContextChain,
    trustedContext: {
      defaultRegionId,
      mentionedStateNames: [...mentioned.stateNames].sort(),
      mentionedDistrictNames: [...mentioned.districtNames].sort(),
    },
    candidates: [...candidates].sort((left, right) =>
      left.regionId.localeCompare(right.regionId),
    ),
  };
}
