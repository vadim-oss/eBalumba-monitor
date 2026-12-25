import {
  currentThreat,
  eventOf,
  expectEqual,
  expectSingleSignal,
  expectThat,
  liveSignals,
  messageLines,
} from '../scenario-checks';
import {
  postAndInspect,
  type ScenarioContext,
  type ScenarioStep,
} from '../scenario-step';

export const TORNADO_EVENT = 'tornadoEventId';
export const TORNADO_CONFIDENCE = 'tornadoConfidence';

export const ALL_CLEAR_TEXT = 'Tornado threat over, all clear in Riverton';

/**
 * A Riverton tornado left open by an earlier run (events live for their TTL)
 * would absorb this run's reports, and the merge step could not show the
 * confidence rising. Ends it with the same all-clear the scenario uses later.
 */
async function endLeftoverTornado(context: ScenarioContext): Promise<string[]> {
  const open = (await context.api.currentThreats()).some(
    (event) =>
      event.threatType === 'STORM_TORNADO' &&
      event.region.communityName === 'Riverton',
  );
  if (!open) {
    return [];
  }
  await postAndInspect(context, 'reset', {
    sourceExternalId: 'northfield-watch',
    text: ALL_CLEAR_TEXT,
  });
  return [
    'a Riverton tornado from an earlier run was still open: ended it first',
  ];
}

/** A community report the deterministic gate can finalize on its own. */
export const deterministicDetectionStep: ScenarioStep = {
  id: 'deterministic-detection',
  title: 'Deterministic detection: a community channel reports a tornado',
  lookAt:
    'Map: a tornado marker on Riverton (Northfield). GET /threats/current lists it; GET /insights/runs/<id> shows path DETERMINISTIC and no LLM call.',
  delayMs: 0,
  async run(context) {
    const reset = await endLeftoverTornado(context);
    const insight = await postAndInspect(context, 'tornado', {
      sourceExternalId: 'northfield-watch',
      text: 'Tornado spotted near Riverton',
    });
    const event = eventOf(liveSignals(insight)[0]);
    if (event) {
      context.memory.set(TORNADO_EVENT, event.id);
      context.memory.set(TORNADO_CONFIDENCE, event.confidence);
    }
    const listed = await currentThreat(context.api, event?.id);
    return {
      happened: [...reset, ...messageLines(insight)],
      checks: [
        expectEqual('a new tornado event', event?.version, 1),
        expectEqual(
          'finalized by the deterministic gate',
          insight.run?.processingPath,
          'DETERMINISTIC',
        ),
        expectEqual('no LLM call', insight.run?.llm.provider, null),
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM_TORNADO',
          regionCode: 'RIVERTON',
          resolutionMethod: 'DETERMINISTIC',
        }),
        expectEqual(
          'GET /threats/current lists an ACTIVE tornado in Riverton',
          listed && [
            listed.status,
            listed.threatType,
            listed.region.communityName,
          ],
          ['ACTIVE', 'STORM_TORNADO', 'Riverton'],
        ),
      ],
    };
  },
};

/** A seeded nickname resolves to its state through the alias index. */
export const aliasResolutionStep: ScenarioStep = {
  id: 'alias-resolution',
  title: 'Alias resolution: "the Lakes" is the nickname of Lakeshire',
  lookAt:
    'Map: the whole Lakeshire state carries a flash flood marker. The run shows the mention "the lakes" resolved to LAKESHIRE.',
  delayMs: 2500,
  async run(context) {
    const insight = await postAndInspect(context, 'lakes-flood', {
      sourceExternalId: 'lakeshire-spotters',
      text: 'Flash flood reported in the Lakes',
    });
    const mention = insight.run?.locationMentions[0];
    const listed = await currentThreat(
      context.api,
      eventOf(liveSignals(insight)[0])?.id,
    );
    return {
      happened: [
        `mention "${mention?.text ?? '?'}" -> ${mention?.regionCode ?? 'unresolved'}`,
        ...messageLines(insight),
      ],
      checks: [
        expectEqual(
          'the nickname resolves to LAKESHIRE',
          mention && [mention.text, mention.regionCode],
          ['the lakes', 'LAKESHIRE'],
        ),
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'START',
          threatType: 'FLOOD_FLASH',
          regionCode: 'LAKESHIRE',
          resolutionMethod: 'DETERMINISTIC',
        }),
        expectEqual(
          'GET /threats/current lists a state-wide flash flood in Lakeshire',
          listed && [listed.status, listed.scopeType, listed.region.stateName],
          ['ACTIVE', 'STATE', 'Lakeshire'],
        ),
      ],
    };
  },
};

/** A second, independent source confirms the first report. */
export const sourcesMergeStep: ScenarioStep = {
  id: 'sources-merge',
  title: 'Two sources, one event: a second channel confirms the tornado',
  lookAt:
    'The Riverton tornado keeps its id, its version goes up and its confidence rises (1 - (1-c1)(1-c2) over independent sources).',
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'tornado-confirmed', {
      sourceExternalId: 'lakeshire-spotters',
      text: 'Tornado on the ground near Riverton',
    });
    const firstEventId = context.memory.get(TORNADO_EVENT);
    const before = Number(context.memory.get(TORNADO_CONFIDENCE) ?? 0);
    const event = eventOf(liveSignals(insight)[0]);
    const listed = await currentThreat(context.api, event?.id);
    if (listed) {
      context.memory.set(TORNADO_CONFIDENCE, listed.confidence);
    }
    return {
      happened: [
        ...messageLines(insight),
        `event confidence ${before.toFixed(3)} -> ${listed?.confidence.toFixed(3) ?? '?'}`,
      ],
      checks: [
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM_TORNADO',
          regionCode: 'RIVERTON',
          resolutionMethod: 'DETERMINISTIC',
        }),
        expectEqual(
          'the signal joins the first tornado event',
          event?.id,
          firstEventId,
        ),
        expectThat(
          'GET /threats/current shows the event with a higher confidence',
          listed !== undefined && listed.confidence > before,
          listed?.confidence,
        ),
      ],
    };
  },
};

/** Route words give every place its role; only the target becomes an event. */
export const movementDirectionStep: ScenarioStep = {
  id: 'movement-direction',
  title:
    'Movement direction: a hailstorm from Westhaven toward Lakeshire Harbour via Highmoor',
  lookAt:
    'The run lists westhaven ORIGIN, lakeshire harbour TARGET, highmoor VIA; the map shows one hail marker on Lakeshire Harbour with an EAST heading arrow.',
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'hail-route', {
      sourceExternalId: 'northfield-watch',
      text: 'Hailstorm moving from Westhaven toward Lakeshire Harbour via Highmoor',
    });
    const roles = (insight.run?.locationMentions ?? []).map(
      (mention) => `${mention.regionCode ?? mention.text}:${mention.role}`,
    );
    const listed = await currentThreat(
      context.api,
      eventOf(liveSignals(insight)[0])?.id,
    );
    return {
      happened: [`roles ${roles.join(', ')}`, ...messageLines(insight)],
      checks: [
        expectEqual('route roles ORIGIN / TARGET / VIA', roles.sort(), [
          'HIGHMOOR:VIA',
          'LAKESHIRE_HARBOUR:TARGET',
          'WESTHAVEN:ORIGIN',
        ]),
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM_HAIL',
          regionCode: 'LAKESHIRE_HARBOUR',
          resolutionMethod: 'DETERMINISTIC',
        }),
        expectEqual(
          'GET /threats/current shows the hail moving EAST',
          listed && [listed.threatType, listed.movementDirection],
          ['STORM_HAIL', 'EAST'],
        ),
      ],
    };
  },
};
