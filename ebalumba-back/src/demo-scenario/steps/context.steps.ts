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
  StepRequirement,
  type ScenarioStep,
} from '../scenario-step';
import { TORNADO_CONFIDENCE, TORNADO_EVENT } from './detection.steps';

export const REPLY_HAIL_EVENT = 'replyHailEventId';
export const INFO_EVENT = 'infoEventId';

/** A reply that only makes sense with its parent: Local RAG resolves it. */
export const replyContextStep: ScenarioStep = {
  id: 'reply-context',
  title:
    'Reply context: "Same place, now large hail as well" answers the tornado report',
  lookAt:
    "The deterministic gate refuses replies (REPLY_CONTEXT); Local RAG matches VERIFIED replies of the same shape and places the hail on the parent's Riverton (locationSource REPLY), with no LLM call.",
  requires: StepRequirement.LOCAL_RAG,
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'reply-hail', {
      sourceExternalId: 'northfield-watch',
      text: 'Same place, now large hail as well',
      replyToKey: 'tornado',
    });
    const signal = liveSignals(insight)[0];
    const event = eventOf(signal);
    if (event) {
      context.memory.set(REPLY_HAIL_EVENT, event.id);
    }
    const listed = await currentThreat(context.api, event?.id);
    return {
      happened: messageLines(insight),
      checks: [
        expectEqual(
          'the gate leaves replies to RAG / LLM',
          insight.run?.deterministicGateRejection,
          'REPLY_CONTEXT',
        ),
        expectEqual(
          'Local RAG accepted the message',
          insight.run?.rag.decision,
          'ACCEPTED_ACTIONABLE',
        ),
        expectEqual('no LLM call', insight.run?.llm.provider, null),
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM_HAIL',
          regionCode: 'RIVERTON',
          resolutionMethod: 'LOCAL_RAG',
        }),
        expectEqual(
          'the place comes from the parent message',
          signal?.locationSource,
          'REPLY',
        ),
        expectEqual(
          'GET /threats/current lists hail in Riverton',
          listed && [listed.threatType, listed.region.communityName],
          ['STORM_HAIL', 'Riverton'],
        ),
      ],
    };
  },
};

/** A trusted structured line is parsed by its contract, never by RAG or an LLM. */
export const wireContractStep: ScenarioStep = {
  id: 'wire-contract',
  title:
    'Trusted wire: "ALERT | Northfield | STORM_TORNADO | ACTIVE" matches WIRE_STATUS_V1',
  lookAt:
    'The run shows contract WIRE_STATUS_V1, finalization trusted_structured_contract, signal resolution RULE. The state-wide wire signal joins the open Riverton tornado of its state (no separate Northfield event) and raises its confidence again.',
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'wire-status', {
      sourceExternalId: 'arcadia-emergency-wire',
      text: 'ALERT | Northfield | STORM_TORNADO | ACTIVE',
    });
    const before = Number(context.memory.get(TORNADO_CONFIDENCE) ?? 0);
    const event = eventOf(liveSignals(insight)[0]);
    const threats = await context.api.currentThreats();
    const listed = threats.find((item) => item.id === event?.id);
    const stateWide = threats.filter(
      (item) =>
        item.threatType === 'STORM_TORNADO' &&
        item.scopeType === 'STATE' &&
        item.region.stateName === 'Northfield',
    );
    return {
      happened: [
        ...messageLines(insight),
        `event confidence ${before.toFixed(3)} -> ${listed?.confidence.toFixed(3) ?? '?'}`,
      ],
      checks: [
        expectEqual(
          'contract WIRE_STATUS_V1 matched and validated',
          insight.run && [
            insight.run.contract.code,
            insight.run.contract.validated,
            insight.run.finalizationReason,
          ],
          ['WIRE_STATUS_V1', true, 'trusted_structured_contract'],
        ),
        expectEqual('no LLM call', insight.run?.llm.provider, null),
        ...expectSingleSignal(insight, {
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM_TORNADO',
          regionCode: 'NORTHFIELD',
          resolutionMethod: 'RULE',
        }),
        expectEqual(
          'the wire signal joins the Riverton tornado event',
          event?.id,
          context.memory.get(TORNADO_EVENT),
        ),
        expectEqual(
          'no separate state-wide Northfield tornado event',
          stateWide.length,
          0,
        ),
        expectThat(
          'the event confidence rises again',
          listed !== undefined && listed.confidence > before,
          listed?.confidence,
        ),
      ],
    };
  },
};

/** A relay of the official alert layer carries no new hazard. */
export const relayOnlyStep: ScenarioStep = {
  id: 'relay-only',
  title: 'Relay only: the wire repeats an official alert',
  lookAt:
    'The run is NON_ACTIONABLE / SERVICE through the WIRE_OFFICIAL_RELAY_V1 contract; nothing changes on the map.',
  delayMs: 2000,
  async run(context) {
    const insight = await postAndInspect(context, 'wire-relay', {
      sourceExternalId: 'arcadia-emergency-wire',
      text: '🟡 Lakeshire Harbour (Lakeshire state)\nYellow level alert. Stay indoors!',
    });
    return {
      happened: messageLines(insight),
      checks: [
        expectEqual(
          'classified NON_ACTIONABLE / SERVICE',
          insight.run && [
            insight.run.messageDecision,
            insight.run.messageClass,
          ],
          ['NON_ACTIONABLE', 'SERVICE'],
        ),
        expectEqual(
          'by the official alert relay contract',
          insight.run?.finalizationReason,
          'official_alert_relay',
        ),
        expectEqual('no signals', insight.signals.length, 0),
        expectEqual('no LLM call', insight.run?.llm.provider, null),
      ],
    };
  },
};

/** An advisory is information with a display horizon, not a hazard. */
export const infoAdvisoryStep: ScenarioStep = {
  id: 'info-advisory',
  title:
    'INFO advisory: "Weather service issued an advisory for Southport for the next 6 hours"',
  lookAt:
    'GET /info/current lists a SHORT_LIVED Southport item with a 6-hour forecast window; no threat marker appears. INFO claims are left to Local RAG (gate reason NON_THREAT_CLAIM).',
  requires: StepRequirement.LOCAL_RAG,
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'advisory', {
      sourceExternalId: 'arcadia-emergency-wire',
      text: 'Weather service issued an advisory for Southport for the next 6 hours',
    });
    const signal = liveSignals(insight)[0];
    const info = (await context.api.currentInfo()).find((event) =>
      event.items.some((item) => item.signalId === signal?.id),
    );
    if (info) {
      context.memory.set(INFO_EVENT, info.id);
    }
    return {
      happened: [
        ...messageLines(insight),
        `info event ${info ? `${info.id.slice(0, 8)} ${info.horizon} in ${info.region.stateName ?? '?'}` : 'not found'}`,
      ],
      checks: [
        expectEqual(
          'the gate leaves INFO claims to RAG / LLM',
          insight.run?.deterministicGateRejection,
          'NON_THREAT_CLAIM',
        ),
        ...expectSingleSignal(insight, {
          kind: 'INFO',
          action: 'START',
          threatType: null,
          regionCode: 'SOUTHPORT',
          resolutionMethod: 'LOCAL_RAG',
        }),
        expectEqual(
          'GET /info/current lists a SHORT_LIVED Southport advisory',
          info && [info.status, info.horizon, info.region.stateName],
          ['ACTIVE', 'SHORT_LIVED', 'Southport'],
        ),
        expectEqual('no threat event', signal?.threatEvents.length, 0),
      ],
    };
  },
};
