import {
  MessageClass,
  MessageDecision,
  RegionType,
  ResolutionMethod,
  SourceType,
} from '../../common/enums';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { LocationMentionOccurrence } from '../claims/location-mentions';
import { needsMessageUnderstanding } from '../claims/message-triage';
import { LinkClaimsNode } from '../nodes/link-claims.node';
import { normalizeMessageText } from '../nodes/normalize-message.node';
import { ProcessingState } from '../state/processing-state';
import { officialAlertRelayEngine } from './engines/official-alert-relay.engine';
import type { AssignedStructureContract } from './structure-parse.types';
import {
  evaluateDeterministicFinalization,
  matchAssignedContracts,
} from './trusted-input-contract';
import { DETERMINISTIC_FINALIZE_ON } from '../testing/processing-config.fixture';

const CONFIG = {
  statusPhrases: [
    'yellow level alert',
    'red level alert',
    'official alert in effect',
    'official alert lifted',
    'red alert lifted',
    'red alert lifted, yellow alert still in effect',
  ],
  tailPhrases: ['stay indoors', 'take care'],
};

const RELAY_CONTRACT: AssignedStructureContract = {
  definitionId: 'relay',
  code: 'WIRE_OFFICIAL_RELAY_V1',
  version: '1',
  parserKey: 'official_alert_relay',
  parserVersion: '1',
  outputSchemaVersion: '1',
  enabled: true,
  priority: 95,
  fullMatchRequired: true,
  supportsMultipleClaims: false,
  supportsReplySemantics: false,
  config: CONFIG,
  configHash: null,
};

function place(phrase: string): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: null,
    region: { id: `id-${phrase}`, type: RegionType.DISTRICT, parentId: 'st' },
    community: null,
    state: { id: 'st', type: RegionType.STATE },
    normalizedPhrase: phrase,
    firstToken: phrase.split(' ')[0],
  } as never;
}

/** Location mentions for the given places, at their offsets in the text. */
function mentionsOf(
  text: string,
  places: string[],
  options: { ambiguous?: string[] } = {},
): LocationMentionOccurrence[] {
  let from = 0;
  return places.map((phrase) => {
    const start = text.indexOf(phrase, from);
    from = start + phrase.length;
    const hit = place(phrase);
    const ambiguous = options.ambiguous?.includes(phrase);
    return {
      start,
      end: start + phrase.length,
      text: phrase,
      normalizedPhrase: phrase,
      resolvedHit: ambiguous ? null : hit,
      candidates: ambiguous ? [hit, place(`${phrase}-2`)] : [hit],
    };
  });
}

function parse(raw: string, places: string[], ambiguous: string[] = []) {
  const text = normalizeMessageText(raw).normalizedText;
  return officialAlertRelayEngine.parse({
    text,
    locationMentions: mentionsOf(text, places, { ambiguous }),
    threatMentions: [],
    config: CONFIG,
    parserVersion: '1',
    outputSchemaVersion: '1',
  });
}

describe('official_alert_relay engine', () => {
  it.each([
    [
      'single alert with a district',
      '🟡 Harbour District (Lakeshire state)\nYellow level alert. Stay indoors!',
      ['harbour district'],
    ],
    [
      'single red alert with a town',
      '🔴 Riverton (Northfield state)\nRed level alert. Stay indoors!',
      ['riverton'],
    ],
    [
      'city-state without a bracket',
      '🟡 Arcadia City\nYellow level alert. Stay indoors!',
      ['arcadia city'],
    ],
    [
      'single all-clear',
      '🟢 Coldwater (Northfield state)\nOfficial alert lifted. Take care!',
      ['coldwater'],
    ],
    [
      'red downgraded to yellow',
      '🟡 Riverton (Northfield state)\nRed alert lifted, yellow alert still in effect. Take care!',
      ['riverton'],
    ],
    [
      'yellow list',
      '🟡 Yellow level alert\n• Harbour District (Lakeshire state)\n• Mirrorlake District (Lakeshire state)',
      ['harbour district', 'mirrorlake district'],
    ],
    [
      'all-clear list',
      '🟢 Official alert lifted\n• Central District (Arcadia City state)',
      ['central district'],
    ],
    [
      'alert list and all-clear list in one message',
      '🟡 Yellow level alert\n• Highcrag District (Highmoor state)\n\n🟢 Official alert lifted\n• Cairnhill District (Highmoor state)',
      ['highcrag district', 'cairnhill district'],
    ],
    [
      'red all-clear list and all-clear list',
      '🟡 Red alert lifted\n• Northgate District (Northfield state)\n\n🟢 Official alert lifted\n• Frostvale District (Northfield state)',
      ['northgate district', 'frostvale district'],
    ],
  ])('finalizes a %s as SERVICE without claims', (_name, raw, places) => {
    const result = parse(raw, places);

    expect(result).toMatchObject({
      matched: true,
      deterministicFinalizable: true,
      reason: 'official_alert_relay',
      claims: [],
      unconsumedTextLength: 0,
      nonActionable: {
        messageClass: MessageClass.SERVICE,
        reason: 'official_alert_relay',
      },
    });
    expect(result.locations.map((item) => item.text)).toEqual(places);
  });

  it('accepts an ambiguous place (Millbrook: three villages)', () => {
    const result = parse(
      '🟡 Millbrook (Highmoor state)\nYellow level alert. Stay indoors!',
      ['millbrook'],
      ['millbrook'],
    );

    expect(result.deterministicFinalizable).toBe(true);
    expect(result.locations[0]).toMatchObject({ ambiguous: true });
  });

  it('matches but does not finalize when a place is unknown', () => {
    const result = parse(
      '🟡 Yellow level alert\n• Highcrag District (Highmoor state)\n• Unknown District (Highmoor state)',
      ['highcrag district'],
    );

    expect(result).toMatchObject({
      matched: true,
      deterministicFinalizable: false,
      reason: 'relay_place_unresolved',
    });
  });

  it.each([
    [
      'a hazard message',
      '🌪 Riverton (Northfield state)\nTornado spotted. Take shelter!',
      ['riverton'],
    ],
    [
      'a status with an extra sentence',
      '🟡 Arcadia City\nYellow level alert. Hail over the city!',
      ['arcadia city'],
    ],
    [
      'a list with a non-bullet line',
      '🟡 Yellow level alert\n• Highcrag District (Highmoor state)\nHail toward Highcrag',
      ['highcrag district'],
    ],
  ])('does not match %s', (_name, raw, places) => {
    expect(parse(raw, places).matched).toBe(false);
  });
});

describe('finalization of an official alert relay', () => {
  function stateFor(raw: string, places: string[], official = true) {
    const text = normalizeMessageText(raw).normalizedText;
    const state = new ProcessingState({
      id: 'raw-relay',
      text: raw,
    } as RawMessage);
    state.normalization.text = text;
    state.extraction.locationMentions = mentionsOf(text, places);
    state.message.sourceIsOfficial = official;
    state.message.sourceType = SourceType.HTTP_API;
    matchAssignedContracts({ state, assigned: [RELAY_CONTRACT] });
    return state;
  }

  const RELAY =
    '🟡 Harbour District (Lakeshire state)\nYellow level alert. Stay indoors!';

  it('finalizes as SERVICE / NON_ACTIONABLE without claims, LLM or local RAG', async () => {
    const state = stateFor(RELAY, ['harbour district']);

    await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);

    expect(state).toMatchObject({
      contract: { validated: true },
      claims: {
        resolved: [],
        needLlm: false,
        linkReason: 'official_alert_relay',
      },
      decision: {
        resolutionMethod: ResolutionMethod.RULE,
        messageDecision: MessageDecision.NON_ACTIONABLE,
        messageClass: MessageClass.SERVICE,
        deterministicFinalizationEligible: true,
      },
    });
    expect(needsMessageUnderstanding(state)).toBe(false);
  });

  it('leaves an unofficial source to local RAG and the LLM', async () => {
    const state = stateFor(RELAY, ['harbour district'], false);

    await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);

    expect(evaluateDeterministicFinalization(state)).toEqual({
      eligible: false,
      reason: 'not_official',
    });
    expect(state.claims.needLlm).toBe(true);
    expect(state.decision.messageDecision).toBe(MessageDecision.UNRESOLVED);
  });

  it('sends a relay with an unknown place to the LLM path', async () => {
    const state = stateFor(
      '🟡 Unknown District (Lakeshire state)\nYellow level alert. Stay indoors!',
      [],
    );

    await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);

    expect(state.contract.matched).toBe(true);
    expect(state.contract.validated).toBe(false);
    expect(state.claims.needLlm).toBe(true);
    expect(state.claims.linkReason).toBe('relay_place_unresolved');
  });
});
