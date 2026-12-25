import type { MessageRunInsightDto } from '../insights/dto/message-run-insight.dto';
import type { RuntimeInsightDto } from '../insights/dto/runtime-insight.dto';

/**
 * The HTTP surface the demo scenario drives and verifies, typed with the
 * fields it reads. The scenario talks to a running backend only through these
 * public endpoints, so it checks exactly what a client would see.
 */

export type MessageRunInsight = MessageRunInsightDto;
export type RuntimeInsight = RuntimeInsightDto;

export interface PostedMessage {
  rawMessageId: string;
  processingStatus: string;
}

export interface DemoMessageInput {
  sourceExternalId: string;
  externalMessageId: string;
  text: string;
  replyToExternalMessageId?: string;
}

export interface RegionSummary {
  id: string;
  code: string | null;
  name: string;
  type: string;
}

export interface PublicThreatEvent {
  id: string;
  version: number;
  threatType: string;
  status: string;
  scopeType: string;
  confidence: number;
  movementDirection: string | null;
  region: {
    stateId: string | null;
    stateName: string | null;
    communityId: string | null;
    communityName: string | null;
  };
}

export interface PublicInfoEvent {
  id: string;
  status: string;
  horizon: string;
  scopeType: string;
  region: { stateId: string | null; stateName: string | null };
  items: Array<{ signalId: string }>;
}

export interface PublicOfficialAlert {
  alertType: string;
  alertLevel: string | null;
  active: boolean;
  coverage: Array<{ regionId: string; mode: string }>;
}

export interface OfficialAlertWebhookChange {
  regionCode: string;
  alertType: string;
  level: string | null;
  active: boolean;
  occurredAt: string;
}

export interface WebhookResponse {
  status: number;
  changedRegionCodes: string[];
}

export interface ScenarioApi {
  health(): Promise<{ status: string }>;
  runtime(): Promise<RuntimeInsight>;
  regions(): Promise<RegionSummary[]>;
  postMessage(input: DemoMessageInput): Promise<PostedMessage>;
  editMessage(rawMessageId: string, text: string): Promise<PostedMessage>;
  messageRun(rawMessageId: string): Promise<MessageRunInsight>;
  currentThreats(): Promise<PublicThreatEvent[]>;
  currentInfo(): Promise<PublicInfoEvent[]>;
  currentOfficialAlerts(): Promise<PublicOfficialAlert[]>;
  /** `signature` overrides the computed one (to show a rejected delivery). */
  sendOfficialAlertWebhook(
    changes: OfficialAlertWebhookChange[],
    secret: string,
    signature?: string,
  ): Promise<WebhookResponse>;
}
