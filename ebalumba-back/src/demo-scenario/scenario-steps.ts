import type { ScenarioStep } from './scenario-step';
import {
  infoAdvisoryStep,
  relayOnlyStep,
  replyContextStep,
  wireContractStep,
} from './steps/context.steps';
import {
  officialAlertWebhookStep,
  sseDeliveryStep,
  vagueMessageStep,
} from './steps/delivery.steps';
import {
  aliasResolutionStep,
  deterministicDetectionStep,
  movementDirectionStep,
  sourcesMergeStep,
} from './steps/detection.steps';
import {
  allClearStep,
  homonymStep,
  reportBeforeEditStep,
  sourceEditRetractionStep,
} from './steps/lifecycle.steps';

/**
 * The demo scenario, in order. Later steps build on earlier ones (the merge,
 * the reply, the wire line and the all-clear all refer to the first tornado
 * report), so the steps run one after another, each after the previous
 * message was fully processed: event grouping depends on that order.
 */
export const DEMO_SCENARIO_STEPS: readonly ScenarioStep[] = [
  deterministicDetectionStep,
  aliasResolutionStep,
  sourcesMergeStep,
  movementDirectionStep,
  replyContextStep,
  wireContractStep,
  relayOnlyStep,
  infoAdvisoryStep,
  allClearStep,
  homonymStep,
  reportBeforeEditStep,
  sourceEditRetractionStep,
  officialAlertWebhookStep,
  vagueMessageStep,
  sseDeliveryStep,
];
