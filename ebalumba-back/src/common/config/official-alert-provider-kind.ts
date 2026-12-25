/** Which official alert provider strategy the backend runs. */
export const OFFICIAL_ALERT_PROVIDER_KINDS = [
  'demo',
  'webhook',
  'none',
] as const;

export type OfficialAlertProviderKind =
  (typeof OFFICIAL_ALERT_PROVIDER_KINDS)[number];

export const DEFAULT_OFFICIAL_ALERT_PROVIDER: OfficialAlertProviderKind =
  'demo';
