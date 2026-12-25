import type { LabeledDatasetRow } from './labeled-dataset';
import { asRecord, repliesFromChainItems } from '../rag-snapshot-fields';
import {
  locationSpansFromExtractionSnapshot,
  RagTextCanonicalizer,
  type CanonicalContext,
} from '../rag-text-canonicalizer';
import {
  firstCanonicalChannelId,
  resolveSourceNamespace,
} from '../../processing/semantic/source-namespace';

/**
 * Canonical context of a dataset row, built exactly as embed builds it. The
 * offline eval reuses it so its query matches both the stored embedding and
 * what live resolution derives from the same message.
 */
export function canonicalizeDatasetRow(
  row: LabeledDatasetRow,
  canonicalizer: RagTextCanonicalizer,
): { context: CanonicalContext; sourceNamespace: string | null } {
  const text = row.normalizedText ?? row.text ?? '';
  const sourceNamespace = resolveSourceNamespace({
    channelIdentity: offlineChannelIdentity(row),
    externalId:
      typeof row.sourceExternalId === 'string' ? row.sourceExternalId : null,
  });
  const context = canonicalizer.canonicalizeContext({
    currentText: text,
    currentMentions: locationSpansFromExtractionSnapshot({
      locationMentions: row.locationMentions,
    }),
    replies: repliesFromChainItems(row.replyContextChain),
    claims: row.resolvedClaims ?? [],
    sourceNamespace,
  });
  return { context, sourceNamespace };
}

function offlineChannelIdentity(row: LabeledDatasetRow): string | null {
  const provenance = asRecord(row.provenance);
  return firstCanonicalChannelId(
    row.telegramChannelId,
    row.channelId,
    provenance.channelId,
    provenance.peerId,
    row.sourceId,
  );
}
