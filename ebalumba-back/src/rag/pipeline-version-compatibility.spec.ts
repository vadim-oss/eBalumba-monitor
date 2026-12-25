import { readFileSync } from 'fs';
import { join } from 'path';
import { PROCESSING_PIPELINE_VERSION } from '../processing/pipeline-version';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
  RAG_VERSION_METADATA_FIELDS,
  currentRagCompatibility,
  ragVersionCompatibility,
} from './rag.constants';

/**
 * The processing pipeline version marks run results: it changes whenever
 * snapshot geo fields, location tiers, relay finalization, seed rules or the
 * claim-linking prompt change what a run records.
 * It must never take part in retrieval compatibility or embedding staleness:
 * existing VERIFIED experiences stay retrievable and are not re-embedded.
 */

const SRC = join(__dirname, '..');
const read = (path: string) => readFileSync(join(SRC, path), 'utf8');

describe('processing pipeline version vs retrieval compatibility', () => {
  it('pins the representation versions of the hierarchical placeholder grammar', () => {
    expect({
      canonicalizer: RAG_CANONICALIZER_VERSION,
      contextRepresentation: RAG_CONTEXT_REPRESENTATION_VERSION,
      skeleton: RAG_SKELETON_VERSION,
      embedding: RAG_EMBEDDING_VERSION,
      schema: RAG_SCHEMA_VERSION,
    }).toEqual({
      canonicalizer: '7',
      contextRepresentation: '4',
      skeleton: '3',
      embedding: 'e5-passage-query-v1',
      schema: '3',
    });
  });

  it('is not a retrieval compatibility field', () => {
    expect(RAG_VERSION_METADATA_FIELDS as readonly string[]).not.toContain(
      'pipelineVersion',
    );
    const expected = currentRagCompatibility({
      embeddingModel: DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    });
    expect(Object.keys(expected)).not.toContain('pipelineVersion');
    // An experience captured by any other pipeline version stays compatible.
    const older = {
      embeddingModel: DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
      embeddingVersion: RAG_EMBEDDING_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      skeletonVersion: RAG_SKELETON_VERSION,
      schemaVersion: RAG_SCHEMA_VERSION,
      pipelineVersion: `${PROCESSING_PIPELINE_VERSION}-other`,
    };
    expect(ragVersionCompatibility(older, expected)).toEqual({
      missing: [],
      mismatched: [],
    });
  });

  it('is not read by the retrieval SQL or by embedding staleness', () => {
    const search = read('rag/rag-experience.search-query.ts');
    expect(search.length).toBeGreaterThan(0);
    expect(search).not.toMatch(/pipeline_version|pipelineVersion/);
    for (const file of [
      'rag/dataset/dataset-context.ts',
      'rag/rag-experience-capture.service.ts',
      'rag/rag-text-canonicalizer.ts',
    ]) {
      expect(read(file)).not.toContain('PROCESSING_PIPELINE_VERSION');
    }
  });
});
