import {
  OFFICIAL_ALERT_WEBHOOK_SIGNATURE_HEADER,
  OFFICIAL_ALERT_WEBHOOK_TIMESTAMP_HEADER,
  signOfficialAlertWebhook,
} from '../official-alert/providers/official-alert-webhook-signature';
import type {
  DemoMessageInput,
  MessageRunInsight,
  OfficialAlertWebhookChange,
  PostedMessage,
  PublicInfoEvent,
  PublicOfficialAlert,
  PublicThreatEvent,
  RegionSummary,
  RuntimeInsight,
  ScenarioApi,
  WebhookResponse,
} from './scenario-api';

/** A non-2xx answer of the backend. */
export class ScenarioHttpError extends Error {
  override readonly name = 'ScenarioHttpError';

  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`${method} ${path} -> HTTP ${status}: ${body.slice(0, 300)}`);
  }
}

/**
 * The request never got an HTTP answer (connection refused or closed). The
 * message names the request and the network cause, which `fetch` keeps in
 * `cause` behind a bare "fetch failed".
 */
export class ScenarioNetworkError extends Error {
  override readonly name = 'ScenarioNetworkError';

  constructor(
    readonly method: string,
    readonly path: string,
    cause: unknown,
  ) {
    super(`${method} ${path} -> no answer: ${describeNetworkCause(cause)}`, {
      cause,
    });
  }
}

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  cause?: unknown;
}

/** Structural check: errors thrown by `fetch` may come from another realm. */
function asErrorLike(value: unknown): ErrorLike | null {
  return typeof value === 'object' && value !== null ? value : null;
}

function describeNetworkCause(error: unknown): string {
  const detail = asErrorLike(asErrorLike(error)?.cause) ?? asErrorLike(error);
  if (!detail || typeof detail.message !== 'string') {
    return String(error);
  }
  const { message, code } = detail;
  return typeof code === 'string' && !message.includes(code)
    ? `${message} (${code})`
    : message;
}

/** `ScenarioApi` over `fetch` against `baseUrl` (e.g. http://127.0.0.1:4100/api/v1). */
export class HttpScenarioApi implements ScenarioApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly timeoutMs = 60_000,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  health(): Promise<{ status: string }> {
    return this.request('GET', '/health');
  }

  runtime(): Promise<RuntimeInsight> {
    return this.request('GET', '/insights/runtime');
  }

  async regions(): Promise<RegionSummary[]> {
    const catalog = await this.request<{ items: RegionSummary[] }>(
      'GET',
      '/regions',
    );
    return catalog.items;
  }

  postMessage(input: DemoMessageInput): Promise<PostedMessage> {
    return this.request('POST', '/demo/messages', input);
  }

  editMessage(rawMessageId: string, text: string): Promise<PostedMessage> {
    return this.request('PATCH', `/demo/messages/${rawMessageId}`, { text });
  }

  messageRun(rawMessageId: string): Promise<MessageRunInsight> {
    return this.request('GET', `/insights/runs/${rawMessageId}`);
  }

  currentThreats(): Promise<PublicThreatEvent[]> {
    return this.request('GET', '/threats/current');
  }

  currentInfo(): Promise<PublicInfoEvent[]> {
    return this.request('GET', '/info/current');
  }

  async currentOfficialAlerts(): Promise<PublicOfficialAlert[]> {
    const current = await this.request<{ alerts: PublicOfficialAlert[] }>(
      'GET',
      '/official-alerts/current',
    );
    return current.alerts;
  }

  async sendOfficialAlertWebhook(
    changes: OfficialAlertWebhookChange[],
    secret: string,
    signature?: string,
  ): Promise<WebhookResponse> {
    const body = JSON.stringify(changes);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await this.send('POST', '/official-alerts/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [OFFICIAL_ALERT_WEBHOOK_TIMESTAMP_HEADER]: timestamp,
        [OFFICIAL_ALERT_WEBHOOK_SIGNATURE_HEADER]:
          signature ?? signOfficialAlertWebhook(secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) {
      return { status: response.status, changedRegionCodes: [] };
    }
    const parsed = JSON.parse(text) as { changedRegionCodes?: string[] };
    return {
      status: response.status,
      changedRegionCodes: parsed.changedRegionCodes ?? [],
    };
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await this.send(method, path, {
      method,
      headers:
        body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ScenarioHttpError(method, path, response.status, text);
    }
    return JSON.parse(text) as T;
  }

  private async send(
    method: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}${path}`, init);
    } catch (error) {
      throw new ScenarioNetworkError(method, path, error);
    }
  }
}
