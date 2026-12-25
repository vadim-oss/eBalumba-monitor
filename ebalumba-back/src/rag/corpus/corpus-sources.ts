import { createHash } from 'crypto';

/**
 * Stable ids of what the corpus bootstrap stores, derived from the dataset
 * version and the row (or seeded source) they belong to. Reply provenance
 * (`contextRawMessageId`) is therefore known before anything is written and
 * stays the same across re-runs.
 */
export function corpusRawMessageId(datasetVersion: string, id: string): string {
  return nameUuid(`labeled-corpus:${datasetVersion}:message:${id}`);
}

export function corpusDatasetSourceId(
  datasetVersion: string,
  sourceExternalId: string,
): string {
  return nameUuid(
    `labeled-corpus:${datasetVersion}:source:${sourceExternalId}`,
  );
}

/**
 * External id of the dataset source that holds a seeded source's labeled
 * messages. The labeled messages never live under the seeded source itself,
 * so they cannot collide with (or show up as) its live messages.
 */
export function corpusDatasetSourceExternalId(
  datasetVersion: string,
  sourceExternalId: string,
): string {
  return `labeled-corpus:${datasetVersion}:${sourceExternalId}`;
}

/** Name-based UUID (version 5 layout over SHA-256). */
function nameUuid(name: string): string {
  const hex = createHash('sha256').update(name).digest('hex');
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80)
    .toString(16)
    .padStart(2, '0');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}
