import {
  placeholderGeoFromRecord,
  type PlaceholderGeo,
} from './hierarchical-placeholders';
import { asRecord, numberField, stringField } from './snapshot-record';

export interface CanonicalLocationSpan {
  start: number;
  end: number;
  text: string;
  regionId: string | null;
  unresolved?: boolean;
  candidateGroup?: Array<{ regionId: string; regionType: string }>;
  /** Proven geo of `regionId`; without it the placeholder is UNRESOLVED. */
  geo?: PlaceholderGeo | null;
}

export function locationSpansFromExtractionSnapshot(
  snapshot: unknown,
): CanonicalLocationSpan[] {
  const record = asRecord(snapshot);
  const mentions = record.locationMentions;
  if (!Array.isArray(mentions)) {
    return [];
  }
  return mentions.flatMap((item) => spanFromMentionRecord(item));
}

export function locationSpansFromReplyItem(
  item: unknown,
  replyText = '',
): CanonicalLocationSpan[] {
  const record = asRecord(item);
  const text = replyText || stringField(record, 'text');
  const mentions = record.locationMentions ?? record.locationCandidates;
  if (Array.isArray(mentions)) {
    return mentions.flatMap((mention) => {
      const span = spanFromMentionRecord(mention);
      if (span.length > 0) {
        return span;
      }
      const row = asRecord(mention);
      const fragment = stringField(row, 'text');
      const candidates = candidateGroupOf(row);
      if (!fragment) {
        return [];
      }
      const start = text.toLowerCase().indexOf(fragment.toLowerCase());
      if (start < 0) {
        return [];
      }
      const resolved =
        candidates.length === 1 ? (candidates[0]?.regionId ?? null) : null;
      return [
        {
          start,
          end: start + fragment.length,
          text: fragment,
          regionId: resolved,
          unresolved: candidates.length !== 1,
          candidateGroup: candidates,
          geo: resolved ? geoForRegion(row, resolved) : null,
        },
      ];
    });
  }
  return [];
}

function spanFromMentionRecord(item: unknown): CanonicalLocationSpan[] {
  const mention = asRecord(item);
  const start = numberField(mention, 'start');
  const end = numberField(mention, 'end');
  if (start == null || end == null || end <= start) {
    return [];
  }
  const candidates = candidateGroupOf(mention);
  const explicit = explicitRegionId(mention);
  const resolved =
    explicit ||
    (candidates.length === 1 ? (candidates[0]?.regionId ?? '') : '');
  return [
    {
      start,
      end,
      text: stringField(mention, 'text'),
      regionId: resolved || null,
      unresolved:
        !resolved || conflictsWithGroup(mention, explicit, candidates),
      candidateGroup: candidates,
      geo: resolved ? geoForRegion(mention, resolved) : null,
    },
  ];
}

function explicitRegionId(mention: Record<string, unknown>): string {
  const resolvedRegion = asRecord(asRecord(mention.resolvedHit).region);
  return (
    stringField(mention, 'regionId') ||
    stringField(mention, 'resolvedRegionId') ||
    stringField(resolvedRegion, 'id')
  );
}

/**
 * An explicit region is resolved only when it is not flagged unresolved and
 * agrees with the kept candidate group (history of the ambiguity). A region
 * outside its group stays unresolved; the region id itself is unchanged, so
 * the placeholder text never depends on this check.
 */
function conflictsWithGroup(
  mention: Record<string, unknown>,
  explicit: string,
  candidates: Array<{ regionId: string; regionType: string }>,
): boolean {
  return (
    Boolean(explicit) &&
    (mention.unresolved === true ||
      (candidates.length > 0 &&
        !candidates.some((candidate) => candidate.regionId === explicit)))
  );
}

/**
 * Proven geo of one region of a mention record: the persisted `regionGeo`
 * entry (snapshot) or the administrative chain of a live hit.
 * Nothing is guessed: a record without either gives null.
 */
function geoForRegion(
  record: Record<string, unknown>,
  regionId: string,
): PlaceholderGeo | null {
  const persisted = placeholderGeoFromRecord(
    asRecord(record.regionGeo)[regionId],
    regionId,
  );
  if (persisted) {
    return persisted;
  }
  const candidates: unknown[] = Array.isArray(record.candidates)
    ? (record.candidates as unknown[])
    : [];
  for (const item of [record.resolvedHit, ...candidates]) {
    const hit = asRecord(item);
    const chain = asRecord(hit.administrative);
    if (
      stringField(asRecord(hit.region), 'id') === regionId &&
      chain.ok === true &&
      chain.regionId === regionId
    ) {
      const geo = placeholderGeoFromRecord(
        {
          regionType: chain.regionType,
          ancestors: chain.ancestors,
          ancestorIds: chain.ancestorIds,
          stateAncestorId: chain.stateAncestorId,
        },
        regionId,
      );
      if (geo) {
        return geo;
      }
    }
  }
  return null;
}

function candidateGroupOf(
  record: Record<string, unknown>,
): Array<{ regionId: string; regionType: string }> {
  const candidates = record.candidates ?? record.regionIds;
  if (!Array.isArray(candidates)) {
    return [];
  }
  return candidates.flatMap((item) => {
    if (typeof item === 'string') {
      return [{ regionId: item, regionType: 'UNKNOWN' }];
    }
    const row = asRecord(item);
    const nested = asRecord(row.region);
    const regionId = stringField(row, 'regionId') || stringField(nested, 'id');
    if (!regionId) {
      return [];
    }
    return [
      {
        regionId,
        regionType: stringField(row, 'regionType') || 'UNKNOWN',
      },
    ];
  });
}
