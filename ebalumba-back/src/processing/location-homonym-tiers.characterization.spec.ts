import { seededLocationAliasIndexService } from '../geo/testing/seeded-location-alias-index.fixture';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import {
  LOCATION_HOMONYM_CASES,
  type LocationExpectation,
} from './__fixtures__/location-homonym-cases';
import { DeterministicExtractionNode } from './nodes/deterministic-extraction.node';
import { LookupAliasesNode } from './nodes/lookup-aliases.node';
import { normalizeMessageText } from './nodes/normalize-message.node';
import { ResolveLocationNode } from './nodes/resolve-location.node';
import { ProcessingState } from './state/processing-state';

/**
 * Characterization of location selection on the seeded Arcadia catalogue:
 * tier wins, top-tier ties, and the qualifiers (bracket, header, source
 * default region) that narrow a tie to one place.
 */

const INDEX_SERVICE = seededLocationAliasIndexService();

async function locate(
  text: string,
  defaultRegionId: string | null,
): Promise<ProcessingState> {
  const state = new ProcessingState({
    id: 'raw-1',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = normalizeMessageText(text).normalizedText;
  state.message.defaultRegionId = defaultRegionId;
  await new DeterministicExtractionNode().execute(state);
  await new LookupAliasesNode(INDEX_SERVICE).execute(state);
  await new ResolveLocationNode(INDEX_SERVICE).execute(state);
  return state;
}

function describeExpectation(expectation: LocationExpectation): string {
  if ('code' in expectation) {
    return `"${expectation.phrase}" -> ${expectation.code}`;
  }
  if ('ambiguous' in expectation) {
    return `"${expectation.phrase}" stays ambiguous`;
  }
  if ('notCode' in expectation) {
    return `"${expectation.phrase}" is not ${expectation.notCode}`;
  }
  return `"${expectation.phrase}" gives no place`;
}

function check(state: ProcessingState, expectation: LocationExpectation): void {
  const mentions = state.extraction.locationMentions.filter(
    (mention) => mention.normalizedPhrase === expectation.phrase,
  );
  const resolvedCodes = mentions
    .map((mention) => mention.resolvedHit?.region.code ?? null)
    .filter((code): code is string => code != null);
  if ('code' in expectation) {
    expect(resolvedCodes).toContain(expectation.code);
  } else if ('ambiguous' in expectation) {
    expect(mentions.length).toBeGreaterThan(0);
    expect(resolvedCodes).toEqual([]);
    expect(
      Math.max(...mentions.map((mention) => mention.candidates.length)),
    ).toBeGreaterThan(1);
  } else if ('notCode' in expectation) {
    expect(resolvedCodes).not.toContain(expectation.notCode);
  } else {
    expect(resolvedCodes).toEqual([]);
  }
}

describe('location homonyms on the seeded catalogue (characterization)', () => {
  for (const item of LOCATION_HOMONYM_CASES) {
    describe(`${item.scenario}: ${JSON.stringify(item.text)}`, () => {
      for (const expectation of item.expect) {
        it(describeExpectation(expectation), async () => {
          check(
            await locate(item.text, item.defaultRegionId ?? null),
            expectation,
          );
        });
      }
    });
  }
});
