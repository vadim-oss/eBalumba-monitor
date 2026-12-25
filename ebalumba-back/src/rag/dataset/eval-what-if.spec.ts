import { mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { RagDatasetQuality } from '../../common/enums';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
} from '../rag.constants';
import { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import { canonicalizeDatasetRow } from './dataset-context';
import { completeFixtureRows, sha256File } from './fixtures/dataset-test-utils';
import { evaluateWhatIf } from './eval-what-if';
import { inStateGeo, regionGeoRecord } from './fixtures/placeholder-geo';

const RESOLVED_MENTION = {
  start: 0,
  end: 8,
  text: 'riverton',
  resolvedRegionId: 'r-riverton',
  candidates: [{ regionId: 'r-riverton', regionType: 'COMMUNITY' }],
  // Dataset rows carry the typed ancestry of each resolved region.
  regionGeo: regionGeoRecord('r-riverton', inStateGeo('r-riverton-state')),
};

const AMBIGUOUS_MENTION = {
  start: 0,
  end: 9,
  text: 'millbrook',
  resolvedRegionId: null,
  candidates: [
    { regionId: 'r-1', regionType: 'COMMUNITY' },
    { regionId: 'r-2', regionType: 'COMMUNITY' },
  ],
};

function vec(x: number, y: number): number[] {
  const values = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  values[0] = x;
  values[1] = y;
  return values;
}

/** A reviewed row whose stored canonical fields come from the embed canonicalizer. */
function row(input: {
  id: string;
  sourceId: string;
  text: string;
  quality: RagDatasetQuality;
  messageClass: string;
  mentions?: unknown[];
}): Record<string, unknown> {
  const base = {
    id: input.id,
    sourceId: input.sourceId,
    externalMessageId: input.id,
    text: input.text,
    normalizedText: input.text,
    locationMentions: input.mentions ?? [RESOLVED_MENTION],
    replyContextChain: [],
    resolvedClaims: [],
  };
  const { context, sourceNamespace } = canonicalizeDatasetRow(
    base,
    new RagTextCanonicalizer(),
  );
  const golden = input.quality === RagDatasetQuality.GOLDEN_HOLDOUT;
  return {
    ...base,
    quality: input.quality,
    split: golden ? 'GOLDEN_HOLDOUT' : 'VERIFIED_CORPUS',
    clusterId: `c-${input.id}`,
    reviewed: true,
    messageDecision: 'NON_ACTIONABLE',
    messageClass: input.messageClass,
    embedding: vec(1, 0),
    embeddingModel: DEFAULT_EMBEDDING_MODEL,
    embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    embeddingRevision: RAG_EMBEDDING_VERSION,
    canonicalizerVersion: RAG_CANONICALIZER_VERSION,
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
    contextRepresentation: context.contextRepresentation,
    locationPlaceholders: context.locationPlaceholders,
    sourceNamespace,
    sourceEmojiTokens: context.sourceEmojiTokens,
    sourceEmojiSignature: context.sourceEmojiSignature,
  };
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const name of ['manifest.json', 'messages.jsonl']) {
    files[name] = await sha256File(join(dir, name));
  }
  return files;
}

describe('eval what-if (read-only)', () => {
  it('measures emoji-scope and blocker variants without touching the dataset', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-what-if-'));
    try {
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: '1',
          sourceDumpHash: 'what-if',
          reviewed: true,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
        }),
        'utf8',
      );
      const golden = RagDatasetQuality.GOLDEN_HOLDOUT;
      const verified = RagDatasetQuality.VERIFIED;
      const rows = [
        // Emoji query: only its own channel shares the namespace.
        row({
          id: 'g-emoji',
          sourceId: '1111111111',
          text: 'riverton 🌊 advert',
          quality: golden,
          messageClass: 'ADVERTISEMENT',
        }),
        row({
          id: 'n-same',
          sourceId: '1111111111',
          text: 'riverton 🌊🌊 discounts',
          quality: verified,
          messageClass: 'ADVERTISEMENT',
        }),
        row({
          id: 'n-other-2',
          sourceId: '2222222222',
          text: 'riverton 🌊 sale',
          quality: verified,
          messageClass: 'ADVERTISEMENT',
        }),
        row({
          id: 'n-other-3',
          sourceId: '3333333333',
          text: 'riverton 🌊 sale',
          quality: verified,
          messageClass: 'ADVERTISEMENT',
        }),
        // Plain query with an ambiguous place: only the blocker slice changes it.
        row({
          id: 'g-unresolved',
          sourceId: '4444444444',
          text: 'millbrook advert',
          quality: golden,
          messageClass: 'ADVERTISEMENT',
          mentions: [AMBIGUOUS_MENTION],
        }),
      ];
      await writeFile(
        join(dir, 'messages.jsonl'),
        rows.map((item) => `${JSON.stringify(item)}\n`).join(''),
        'utf8',
      );
      await completeFixtureRows(dir);
      expect(rows[0]?.sourceEmojiTokens).not.toEqual([]);
      expect(rows[0]?.sourceEmojiSignature).not.toBe(
        rows[1]?.sourceEmojiSignature,
      );
      const before = await snapshot(dir);
      const filesBefore = new Set(await readdir(dir));

      const report = await evaluateWhatIf(dir, {
        embedQuery: async () => vec(1, 0),
      });

      const emoji = Object.fromEntries(
        report.emojiScopeVariants.map((item) => [item.name, item]),
      );
      for (const name of [
        'BASELINE',
        'NAMESPACE_ONLY',
        'NAMESPACE_TOKEN_OVERLAP',
        'NAMESPACE_TOKEN_SET_EQUAL',
      ]) {
        expect(emoji[name]?.acceptedNonActionable).toBe(0);
      }
      expect(emoji.NO_EMOJI_SCOPE).toMatchObject({
        acceptedNonActionable: 1,
        correct: 1,
        precision: 1,
      });
      expect(
        emoji.NO_EMOJI_SCOPE?.changedFromBaseline.map((item) => item.id),
      ).toEqual(['g-emoji']);

      expect(report.invariants.maxSourcesPerNamespace).toBe(1);
      expect(report.invariants.namespaceScopeContradiction.holds).toBe(true);
      const invariant = Object.fromEntries(
        report.invariants.perVariant.map((item) => [item.variant, item]),
      );
      expect(invariant.NAMESPACE_ONLY?.maxDistinctSourceIds).toBe(1);
      expect(
        invariant.NAMESPACE_ONLY?.cannotReachIgnoreMinVerifiedNeighbors,
      ).toEqual(['g-emoji']);
      expect(
        invariant.NO_EMOJI_SCOPE?.cannotReachIgnoreMinVerifiedNeighbors,
      ).toEqual([]);

      const blockers = Object.fromEntries(
        report.blockerVariants.map((item) => [item.name, item]),
      );
      expect(
        blockers.BASELINE_BLOCKERS?.rejectionReasons.UNRESOLVED_FRAGMENTS,
      ).toBe(1);
      expect(
        blockers.NO_UNRESOLVED_FRAGMENTS_BLOCKER?.changedFromBaseline.map(
          (item) => item.id,
        ),
      ).toEqual(['g-unresolved']);

      // Read-only: dataset files are byte-identical; only the report files appear.
      expect(await snapshot(dir)).toEqual(before);
      const added = (await readdir(dir))
        .filter((name) => !filesBefore.has(name))
        .sort();
      expect(added).toEqual([
        'eval-what-if-details.jsonl',
        'eval-what-if.json',
        'eval-what-if.md',
      ]);
      const details = (
        await readFile(join(dir, 'eval-what-if-details.jsonl'), 'utf8')
      )
        .trim()
        .split('\n');
      expect(details).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
