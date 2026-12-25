import { isDeepStrictEqual } from 'util';
import type {
  MessageRunInsight,
  PublicThreatEvent,
  ScenarioApi,
} from './scenario-api';
import type { ScenarioCheck } from './scenario-step';

type Signal = MessageRunInsight['signals'][number];

export function expectEqual<T>(
  label: string,
  actual: T,
  expected: T,
): ScenarioCheck {
  const pass = isDeepStrictEqual(actual, expected);
  return { label, pass, actual: pass ? undefined : JSON.stringify(actual) };
}

export function expectThat(
  label: string,
  pass: boolean,
  actual?: unknown,
): ScenarioCheck {
  return {
    label,
    pass,
    actual: pass || actual === undefined ? undefined : JSON.stringify(actual),
  };
}

/**
 * A failed check for a step whose previous step left no `what` event id:
 * the condition cannot be verified, so it is never reported as passing.
 */
export function missingPrerequisite(
  label: string,
  what: string,
): ScenarioCheck {
  return {
    label,
    pass: false,
    actual: `no ${what} event id recorded by the previous step`,
  };
}

/** Signals of the message that were not retracted. */
export function liveSignals(insight: MessageRunInsight): Signal[] {
  return insight.signals.filter((signal) => !signal.retracted);
}

/** The first threat event a signal feeds, if any. */
export function eventOf(signal: Signal | undefined) {
  return signal?.threatEvents[0];
}

/** One line on how the message was resolved. */
function runSummary(insight: MessageRunInsight): string {
  const run = insight.run;
  if (!run) {
    return `no understanding run yet (status ${insight.processingStatus})`;
  }
  const parts = [
    `path ${run.processingPath}`,
    `decision ${run.messageDecision}/${run.messageClass}`,
  ];
  if (run.contract.validated) {
    parts.push(`contract ${run.contract.code ?? '?'}`);
  }
  if (run.deterministicGateRejection) {
    parts.push(`gate rejected: ${run.deterministicGateRejection}`);
  }
  if (run.rag.decision) {
    parts.push(`Local RAG ${run.rag.decision}`);
  }
  parts.push(
    run.llm.provider
      ? `LLM ${run.llm.provider}`
      : `no LLM${run.llm.skipReason ? ` (${run.llm.skipReason})` : ''}`,
  );
  return parts.join(', ');
}

/** One line per signal: what, where, how and which event it feeds. */
function signalSummary(signal: Signal): string {
  const what = [signal.kind, signal.action, signal.threatType]
    .filter(Boolean)
    .join(' ');
  const event = eventOf(signal);
  const feeds = event
    ? ` -> event ${event.id.slice(0, 8)} ${event.status} v${event.version} confidence ${event.confidence.toFixed(3)}`
    : '';
  const retracted = signal.retracted
    ? ` [retracted: ${signal.retractionReason ?? '?'}]`
    : '';
  return `signal ${what} at ${signal.regionCodes.join(', ') || '?'} via ${signal.resolutionMethod}, confidence ${signal.totalConfidence.toFixed(3)}${feeds}${retracted}`;
}

/** The run line plus one line per signal. */
export function messageLines(insight: MessageRunInsight): string[] {
  return [runSummary(insight), ...insight.signals.map(signalSummary)];
}

export async function currentThreat(
  api: ScenarioApi,
  eventId: string | undefined,
): Promise<PublicThreatEvent | undefined> {
  if (!eventId) {
    return undefined;
  }
  return (await api.currentThreats()).find((event) => event.id === eventId);
}

/** Checks a message produced exactly one live signal of this shape. */
export function expectSingleSignal(
  insight: MessageRunInsight,
  expected: {
    kind: string;
    action: string;
    threatType: string | null;
    regionCode: string;
    resolutionMethod: string;
  },
): ScenarioCheck[] {
  const signals = liveSignals(insight);
  const [signal] = signals;
  return [
    expectEqual('exactly one signal', signals.length, 1),
    expectEqual(
      `signal is ${expected.kind} ${expected.action} ${expected.threatType ?? ''} at ${expected.regionCode}`.replace(
        /\s+/g,
        ' ',
      ),
      signal
        ? [signal.kind, signal.action, signal.threatType, signal.regionCodes]
        : null,
      [
        expected.kind,
        expected.action,
        expected.threatType,
        [expected.regionCode],
      ],
    ),
    expectEqual(
      `resolved by ${expected.resolutionMethod}`,
      signal?.resolutionMethod,
      expected.resolutionMethod,
    ),
  ];
}
