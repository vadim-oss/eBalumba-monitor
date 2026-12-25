import {
  repliesFromChainItems,
  repliesFromSnapshot,
} from './rag-snapshot-fields';
import { canonicalContextOfRun } from './run-canonical-context';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import { canonicalizeDatasetRow } from './dataset/dataset-context';

const chain = [
  {
    rawMessageId: 'raw-1',
    depth: 1,
    text: 'Storms over Northfield',
    locationCandidates: [
      { text: 'Northfield', regionIds: ['region-north'], regionGeo: {} },
    ],
  },
  // A media-only parent: no text, so no reply segment anywhere.
  { rawMessageId: 'raw-2', depth: 2, text: '' },
  // No id: skipped as well.
  { depth: 3, text: 'orphan' },
];

describe('reply chain parser', () => {
  it('reads text, id and depth with one rule and skips incomplete items', () => {
    expect(repliesFromChainItems(chain)).toEqual([
      {
        text: 'Storms over Northfield',
        mentions: [
          expect.objectContaining({
            text: 'Northfield',
            regionId: 'region-north',
            start: 12,
          }),
        ],
        rawMessageId: 'raw-1',
        depth: 1,
      },
    ]);
    expect(
      repliesFromChainItems([
        { id: 'row-1', normalizedText: 'normalized', text: 'Raw' },
      ]),
    ).toEqual([
      { text: 'normalized', mentions: [], rawMessageId: 'row-1', depth: 1 },
    ]);
    expect(repliesFromChainItems(null)).toEqual([]);
    expect(repliesFromSnapshot({ items: chain })).toEqual(
      repliesFromChainItems(chain),
    );
  });

  it('gives capture, the live query and the offline eval the same canonical context', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const captured = canonicalContextOfRun(canonicalizer, {
      currentMessageSnapshot: { normalizedText: 'Still there' },
      extractionSnapshot: { locationMentions: [] },
      replyContextSnapshot: { items: chain },
      resolvedClaims: [],
    }).context;
    const live = canonicalizer.canonicalizeContext({
      currentText: 'Still there',
      currentMentions: [],
      replies: repliesFromSnapshot({ items: chain }),
      claims: [],
      sourceNamespace: null,
    });
    const offline = canonicalizeDatasetRow(
      {
        id: 'row',
        normalizedText: 'Still there',
        locationMentions: [],
        replyContextChain: chain,
        resolvedClaims: [],
      },
      canonicalizer,
    ).context;

    expect(live.contextRepresentation).toBe(captured.contextRepresentation);
    expect(offline.contextRepresentation).toBe(captured.contextRepresentation);
    expect(captured.contextRepresentation).toContain('Storms over');
    expect(captured.contextRepresentation).not.toContain('orphan');
  });
});
