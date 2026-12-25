import {
  currentThreat,
  eventOf,
  expectEqual,
  expectSingleSignal,
  expectThat,
  liveSignals,
  messageLines,
  missingPrerequisite,
} from '../scenario-checks';
import { ResolutionMethod } from '../../common/enums';
import { postAndInspect, type ScenarioStep } from '../scenario-step';
import { REPLY_HAIL_EVENT } from './context.steps';
import { ALL_CLEAR_TEXT, TORNADO_EVENT } from './detection.steps';

const OAKRIDGE_EVENT = 'oakridgeEventId';

/** An all-clear that names its hazard ends exactly that event. */
export const allClearStep: ScenarioStep = {
  id: 'all-clear',
  title: 'All clear: "Tornado threat over, all clear in Riverton"',
  lookAt:
    'The Riverton tornado disappears from GET /threats/current (status ENDED); the hail reported in the reply stays: an all-clear ends the hazard it names.',
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'all-clear', {
      sourceExternalId: 'northfield-watch',
      text: ALL_CLEAR_TEXT,
    });
    const tornadoId = context.memory.get(TORNADO_EVENT);
    const ended = eventOf(liveSignals(insight)[0]);
    const threats = await context.api.currentThreats();
    const hailId = context.memory.get(REPLY_HAIL_EVENT);
    return {
      happened: messageLines(insight),
      checks: [
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'END',
          threatType: 'STORM_TORNADO',
          regionCode: 'RIVERTON',
          resolutionMethod: 'DETERMINISTIC',
        }),
        expectEqual(
          'the Riverton tornado event is ENDED',
          ended && [ended.id, ended.status],
          [tornadoId, 'ENDED'],
        ),
        expectThat(
          'GET /threats/current does not list it any more',
          !threats.some((event) => event.id === tornadoId),
        ),
        hailId === undefined
          ? missingPrerequisite('the Riverton hail is still listed', 'hail')
          : expectThat(
              'the Riverton hail is still listed',
              threats.some((event) => event.id === hailId),
            ),
      ],
    };
  },
};

/** A place name shared by three villages: a genuine top-tier tie. */
export const homonymStep: ScenarioStep = {
  id: 'homonym-ambiguity',
  title:
    'Homonym: "Tornado spotted near Millbrook" (three villages share the name)',
  lookAt:
    'The run shows gate rejection AMBIGUOUS_LOCATION with every Millbrook candidate. With AI off nothing is guessed: no signal. With AI on the tool-calling ambiguity agent decides.',
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'millbrook', {
      sourceExternalId: 'harbour-neighbours',
      text: 'Tornado spotted near Millbrook',
    });
    const mention = insight.run?.locationMentions[0];
    const aiOff = !context.runtime.ai.enabled;
    return {
      happened: [
        `mention "${mention?.text ?? '?'}" candidates ${mention?.candidateRegionCodes.join(', ') ?? '?'}`,
        ...messageLines(insight),
      ],
      checks: [
        expectEqual(
          'the gate reports AMBIGUOUS_LOCATION',
          insight.run?.deterministicGateRejection,
          'AMBIGUOUS_LOCATION',
        ),
        expectThat(
          'Millbrook has several candidate regions',
          (mention?.candidateRegionCodes.length ?? 0) >= 2,
          mention?.candidateRegionCodes,
        ),
        ...(aiOff
          ? [
              expectEqual(
                'with AI off it is not finalized: UNRESOLVED, no signal',
                [insight.run?.messageDecision, insight.signals.length],
                ['UNRESOLVED', 0],
              ),
              expectEqual(
                'the agent was skipped',
                insight.run?.llm.skipReason,
                'ai_disabled',
              ),
            ]
          : [
              expectThat(
                'with AI on, any signal comes from the ambiguity agent',
                liveSignals(insight).every(
                  (signal) =>
                    signal.resolutionMethod === ResolutionMethod.AGENT,
                ),
                liveSignals(insight).map((signal) => signal.resolutionMethod),
              ),
            ]),
      ],
    };
  },
};

/** The report that the source will edit in the next step. */
export const reportBeforeEditStep: ScenarioStep = {
  id: 'report-before-edit',
  title:
    'A report the source will take back: "Flash flood on the main road in Oakridge"',
  lookAt: 'Map: a flash flood marker on Oakridge (Eastmarch).',
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'oakridge', {
      sourceExternalId: 'harbour-neighbours',
      text: 'Flash flood on the main road in Oakridge',
    });
    const event = eventOf(liveSignals(insight)[0]);
    if (event) {
      context.memory.set(OAKRIDGE_EVENT, event.id);
    }
    const listed = await currentThreat(context.api, event?.id);
    return {
      happened: messageLines(insight),
      checks: [
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'START',
          threatType: 'FLOOD_FLASH',
          regionCode: 'OAKRIDGE',
          resolutionMethod: 'DETERMINISTIC',
        }),
        expectEqual('GET /threats/current lists it', listed?.status, 'ACTIVE'),
      ],
    };
  },
};

/** A source-side edit retracts what the old text claimed. */
export const sourceEditRetractionStep: ScenarioStep = {
  id: 'source-edit-retraction',
  title:
    'Source edit: the report becomes "Sorry, posted in the wrong group, please ignore"',
  lookAt:
    'PATCH /demo/messages/<id> takes the path of an edited Telegram post: the old signal is retracted (SOURCE_MESSAGE_EDITED), the Oakridge marker disappears, the new text claims nothing.',
  delayMs: 4000,
  async run(context) {
    const rawMessageId = context.messages.get('oakridge');
    if (!rawMessageId) {
      return {
        happened: [],
        checks: [expectThat('the report of the previous step exists', false)],
      };
    }
    await context.api.editMessage(
      rawMessageId,
      'Sorry, posted in the wrong group, please ignore',
    );
    const insight = await context.api.messageRun(rawMessageId);
    const eventId = context.memory.get(OAKRIDGE_EVENT);
    const retracted = insight.signals.filter((signal) => signal.retracted);
    return {
      happened: messageLines(insight),
      checks: [
        expectThat('the message is marked edited', insight.edited),
        expectEqual(
          'the old signal is retracted because the source edited it',
          retracted.map((signal) => String(signal.retractionReason)),
          ['SOURCE_MESSAGE_EDITED'],
        ),
        expectEqual(
          'the new text produces no signal',
          liveSignals(insight).length,
          0,
        ),
        eventId === undefined
          ? missingPrerequisite(
              'GET /threats/current does not list the Oakridge flood any more',
              'Oakridge flood',
            )
          : expectEqual(
              'GET /threats/current does not list the Oakridge flood any more',
              await currentThreat(context.api, String(eventId)),
              undefined,
            ),
      ],
    };
  },
};
