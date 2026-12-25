import { ClaimLocationSource } from '../common/enums';
import type {
  LocationAllowlist,
  ReplyAllowlistItem,
} from './local-experience-resolver';
import {
  occurrencesOf,
  type LocationPlaceholderMapping,
  type LocationPlaceholderMeta,
} from './claim-skeleton';
import {
  asRecord,
  numberField,
  stringArray,
  stringField,
} from './snapshot-record';

interface AllowlistOccurrence {
  provenance?: ClaimLocationSource | null;
  rawMessageId?: string | null;
  replyDepth?: number | null;
}

export function allowlistFromPlaceholders(
  mapping: LocationPlaceholderMapping,
  defaultRegionId: string | null,
): LocationAllowlist {
  const currentRegionIds = new Set<string>();
  const replyByKey = new Map<string, ReplyAllowlistItem>();
  for (const item of Object.values(mapping)) {
    if (!item.regionId || item.unresolved) {
      continue;
    }
    for (const occurrence of allowlistOccurrences(item)) {
      const provenance = occurrence.provenance ?? ClaimLocationSource.CURRENT;
      if (provenance === ClaimLocationSource.CURRENT) {
        currentRegionIds.add(item.regionId);
      }
      if (provenance === ClaimLocationSource.REPLY) {
        addReplyRegion(replyByKey, occurrence, item.regionId);
      }
    }
  }
  return {
    currentRegionIds,
    replyItems: [...replyByKey.values()].filter((item) => item.rawMessageId),
    defaultRegionId,
  };
}

/** Placeholder occurrences, or one occurrence built from the flat metadata. */
function allowlistOccurrences(
  item: LocationPlaceholderMeta,
): AllowlistOccurrence[] {
  const occurrences = occurrencesOf(item);
  if (occurrences.length > 0) {
    return occurrences;
  }
  return [
    {
      provenance: item.provenance ?? ClaimLocationSource.CURRENT,
      rawMessageId: item.rawMessageId || item.replyRawMessageId || '',
      replyDepth: item.replyDepth ?? 1,
    },
  ];
}

function addReplyRegion(
  replyByKey: Map<string, ReplyAllowlistItem>,
  occurrence: AllowlistOccurrence,
  regionId: string,
): void {
  const rawMessageId = occurrence.rawMessageId ?? '';
  const depth = occurrence.replyDepth ?? 1;
  const key = `${rawMessageId}:${depth}`;
  const group = replyByKey.get(key) ?? {
    rawMessageId,
    depth,
    regionIds: new Set<string>(),
  };
  group.regionIds.add(regionId);
  replyByKey.set(key, group);
}

export function defaultRegionIdFromSnapshots(input: {
  currentMessageSnapshot?: unknown;
  extractionSnapshot?: unknown;
}): string | null {
  const current = asRecord(input.currentMessageSnapshot);
  return (
    stringField(current, 'defaultRegionId') ||
    stringField(asRecord(current.sourceContext), 'defaultRegionId') ||
    stringField(asRecord(current.trustedContext), 'defaultRegionId') ||
    stringField(asRecord(input.extractionSnapshot), 'defaultRegionId') ||
    null
  );
}

export function allowlistFromSnapshots(input: {
  locationPlaceholders: LocationPlaceholderMapping;
  extractionSnapshot: unknown;
  replyContextSnapshot: unknown;
  defaultRegionId?: string | null;
}): LocationAllowlist {
  const allowlist = allowlistFromPlaceholders(
    input.locationPlaceholders,
    input.defaultRegionId ??
      defaultRegionIdFromSnapshots({
        extractionSnapshot: input.extractionSnapshot,
      }),
  );
  addMentionRegions(allowlist, input.extractionSnapshot);
  addReplyContextRegions(allowlist, input.replyContextSnapshot);
  return allowlist;
}

function addMentionRegions(
  allowlist: LocationAllowlist,
  extractionSnapshot: unknown,
): void {
  const mentions = asRecord(extractionSnapshot).locationMentions;
  if (!Array.isArray(mentions)) {
    return;
  }
  for (const mention of mentions as unknown[]) {
    const record = asRecord(mention);
    const regionId = stringField(record, 'regionId');
    if (regionId) {
      allowlist.currentRegionIds.add(regionId);
    }
    for (const id of stringArray(record.regionIds)) {
      allowlist.currentRegionIds.add(id);
    }
  }
}

function addReplyContextRegions(
  allowlist: LocationAllowlist,
  replyContextSnapshot: unknown,
): void {
  const items = asRecord(replyContextSnapshot).items;
  if (!Array.isArray(items)) {
    return;
  }
  for (const item of items as unknown[]) {
    const record = asRecord(item);
    const rawId = stringField(record, 'rawMessageId');
    if (!rawId) {
      continue;
    }
    const depth = numberField(record, 'depth') ?? 1;
    const regionIds = candidateRegionIds(record.locationCandidates);
    const existing = allowlist.replyItems.find(
      (entry) => entry.rawMessageId === rawId && entry.depth === depth,
    );
    if (existing) {
      for (const id of regionIds) {
        existing.regionIds.add(id);
      }
    } else {
      allowlist.replyItems.push({ rawMessageId: rawId, depth, regionIds });
    }
  }
}

function candidateRegionIds(candidates: unknown): Set<string> {
  const regionIds = new Set<string>();
  if (Array.isArray(candidates)) {
    for (const candidate of candidates as unknown[]) {
      for (const id of stringArray(asRecord(candidate).regionIds)) {
        regionIds.add(id);
      }
    }
  }
  return regionIds;
}

/**
 * The extraction snapshot as live Local RAG saw it. A location selected after
 * Local RAG (`resolutionStage: POST_LOCAL_RAG`) is shown unresolved with its
 * original candidates; PRE_LOCAL_RAG selections and snapshots without a
 * stage are unchanged. Returns a copy; the persisted snapshot is not mutated.
 */
export function preLocalRagExtractionSnapshot(
  extractionSnapshot: unknown,
): unknown {
  const record = asRecord(extractionSnapshot);
  const mentions = record.locationMentions;
  if (!Array.isArray(mentions)) {
    return extractionSnapshot;
  }
  return {
    ...record,
    locationMentions: mentions.map((mention: unknown) => {
      const row = asRecord(mention);
      return row.resolutionStage === 'POST_LOCAL_RAG'
        ? { ...row, regionId: null, regionType: null, resolutionStage: null }
        : mention;
    }),
  };
}

export function unresolvedMentionCount(extractionSnapshot: unknown): number {
  const mentions = asRecord(extractionSnapshot).locationMentions;
  if (!Array.isArray(mentions)) {
    return 0;
  }
  return mentions.filter((mention) => {
    const record = asRecord(mention);
    return !stringField(record, 'regionId');
  }).length;
}

export function locationMentionCount(extractionSnapshot: unknown): number {
  const mentions = asRecord(extractionSnapshot).locationMentions;
  return Array.isArray(mentions) ? mentions.length : 0;
}
