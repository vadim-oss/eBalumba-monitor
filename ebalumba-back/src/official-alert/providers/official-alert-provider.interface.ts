/**
 * Strategy for feeding official alerts into `OfficialAlertService`.
 *
 * One provider strategy runs per process, selected by OFFICIAL_ALERT_PROVIDER
 * (with `demo` and a webhook secret it is the demo timeline plus the webhook
 * receiver, see `createOfficialAlertProvider`). A provider only reports changes; persistence, SSE delivery and all-clear
 * handling stay in the service, so every provider behaves the same downstream.
 */
export interface OfficialAlertProvider {
  readonly name: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Injection token of the selected provider. */
export const OFFICIAL_ALERT_PROVIDER = Symbol('OFFICIAL_ALERT_PROVIDER');
