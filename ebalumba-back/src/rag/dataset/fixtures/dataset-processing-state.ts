import { LocationMentionRole, RegionType } from '../../../common/enums';
import type { Region } from '../../../geo/entities/region.entity';
import type { IndexedLocationPhrase } from '../../../geo/location-alias-index';
import type { RawMessage } from '../../../ingestion/entities/raw-message.entity';
import type { LocationMentionOccurrence } from '../../../processing/claims/location-mentions';
import { ProcessingState } from '../../../processing/state/processing-state';
import { asRecord, stringField } from '../../rag-snapshot-fields';
import { datasetText } from '../dataset-value';

/** Region ids and candidates a dataset row's claims may use. */
export interface DatasetAllowlists {
  currentRegionIds: string[];
  currentCandidates?: Array<{ regionId: string; regionType: string }>;
  replyItems: Array<{
    rawMessageId: string;
    depth: number;
    regionIds: string[];
    candidates?: Array<{ regionId: string; regionType: string }>;
  }>;
  defaultRegionId: string | null;
}

/**
 * The processing state the claim linker sees for a dataset row: its text,
 * stored location mentions (or allowlist candidates) and reply chain.
 */
export function processingStateFromDataset(
  row: Record<string, unknown>,
  allowlists: DatasetAllowlists | null,
): ProcessingState {
  const state = new ProcessingState({
    id: datasetText(row.id, 'dataset'),
    text: datasetText(row.text ?? row.normalizedText),
    sourceId: datasetText(row.sourceId, 'dataset'),
    publishedAt: new Date(),
  } as RawMessage);
  state.normalization.text = datasetText(row.normalizedText ?? row.text);
  state.message.defaultRegionId = allowlists?.defaultRegionId ?? null;
  state.extraction.locationMentions = mentionsFromJson(
    row.locationMentions,
    allowlists?.currentCandidates,
  );
  state.location.hits = state.extraction.locationMentions.flatMap((mention) =>
    mention.resolvedHit ? [mention.resolvedHit] : [],
  );
  state.location.ambiguousHits = state.extraction.locationMentions.flatMap(
    (mention) => (mention.resolvedHit ? [] : mention.candidates),
  );
  const chain = Array.isArray(row.replyContextChain)
    ? row.replyContextChain
    : (allowlists?.replyItems ?? []);
  state.reply.chain = (chain as unknown[]).map((item, index) => {
    const record = asRecord(item);
    const rawMessageId = datasetText(
      record.rawMessageId ?? record.id,
      `reply-${index}`,
    );
    const depth = Number(record.depth ?? index + 1);
    const replyAllow = allowlists?.replyItems.find(
      (entry) => entry.rawMessageId === rawMessageId && entry.depth === depth,
    );
    return {
      rawMessageId,
      externalMessageId: datasetText(record.externalMessageId, rawMessageId),
      text: datasetText(record.text ?? record.normalizedText),
      publishedAt: new Date(),
      depth,
      relation: 'REPLY' as const,
      locationMentions: mentionsFromJson(
        record.locationMentions,
        replyAllow?.candidates,
      ),
    };
  });
  return state;
}

function mentionsFromJson(
  value: unknown,
  fallbackCandidates?: Array<{ regionId: string; regionType: string }>,
): LocationMentionOccurrence[] {
  if (!Array.isArray(value)) {
    if (!fallbackCandidates?.length) {
      return [];
    }
    return fallbackCandidates.map((candidate, index) =>
      mentionFromCandidate(candidate, index),
    );
  }
  return value.map((item, index) => {
    const record = asRecord(item);
    const candidates =
      candidatesFromJson(record.candidates) ??
      (fallbackCandidates ?? []).map((candidate) =>
        stubHit(candidate.regionId, candidate.regionType),
      );
    const resolvedId =
      stringField(record, 'resolvedRegionId') ||
      stringField(record, 'regionId');
    const resolved =
      resolvedId && candidates.length === 1
        ? candidates[0]
        : (candidates.find((hit) => hit.region.id === resolvedId) ?? null);
    return {
      start: Number(record.start ?? index),
      end: Number(record.end ?? index + 1),
      text: stringField(record, 'text'),
      normalizedPhrase: stringField(record, 'text'),
      resolvedHit: resolved,
      candidates,
      role: LocationMentionRole.TARGET,
    };
  });
}

function mentionFromCandidate(
  candidate: { regionId: string; regionType: string },
  index: number,
): LocationMentionOccurrence {
  const hit = stubHit(candidate.regionId, candidate.regionType);
  return {
    start: index,
    end: index + 1,
    text: candidate.regionId,
    normalizedPhrase: candidate.regionId,
    resolvedHit: hit,
    candidates: [hit],
    role: LocationMentionRole.TARGET,
  };
}

function candidatesFromJson(value: unknown): IndexedLocationPhrase[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  return value.flatMap((item) => {
    const record = asRecord(item);
    const regionId = stringField(record, 'regionId');
    if (!regionId) {
      return [];
    }
    return [
      stubHit(
        regionId,
        stringField(record, 'regionType') || RegionType.COMMUNITY,
      ),
    ];
  });
}

function stubHit(regionId: string, regionType: string): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: null,
    region: {
      id: regionId,
      type: regionType as RegionType,
      parentId: null,
      name: regionId,
    } as Region,
    community: null,
    state: null,
    country: null,
    normalizedPhrase: regionId,
    firstToken: regionId,
  };
}
