import { OfficialAlertClosingTargets } from '../official-alert/official-alert-coverage';
import { ThreatStatus } from '../common/enums';
import { THREAT_EVENT_RETURNING_COLUMNS } from './event-row';

export function eventMatchesClosingTargets(
  event: { communityId: string | null; stateId: string | null },
  targets: OfficialAlertClosingTargets,
): boolean {
  if (event.communityId) {
    return targets.communityIds.includes(event.communityId);
  }
  return Boolean(event.stateId && targets.stateIds.includes(event.stateId));
}

export function isEligibleOfficialAllClearAge(
  lastEvidenceAt: Date,
  minAgeSec: number,
  now: Date,
): boolean {
  return now.getTime() - lastEvidenceAt.getTime() >= minAgeSec * 1000;
}

export const OFFICIAL_ALL_CLEAR_CLOSEABLE_STATUSES = [
  ThreatStatus.ACTIVE,
] as const;

export const CLOSE_BY_OFFICIAL_ALL_CLEAR_SQL = `
UPDATE threat_events AS event
SET
  status = $1,
  ended_at = $2::timestamptz,
  updated_at = NOW(),
  version = event.version + 1,
  end_reason = $3
WHERE event.id = ANY($4::uuid[])
  AND event.status::text = ANY($5::text[])
  AND event.last_evidence_at <= $2::timestamptz
  AND event.last_evidence_at + ($6::int * INTERVAL '1 second') <= NOW()
RETURNING${THREAT_EVENT_RETURNING_COLUMNS}
`;
