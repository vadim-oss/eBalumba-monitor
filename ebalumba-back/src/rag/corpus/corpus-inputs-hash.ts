import { createHash } from 'crypto';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { PROCESSING_PIPELINE_VERSION } from '../../processing/pipeline-version';
import {
  currentRagCompatibility,
  RAG_CONTEXT_REPRESENTATION_VERSION,
} from '../rag.constants';

export interface CorpusInputs {
  /** Absolute seed directory; its top-level `*.json` catalogues are hashed. */
  seedDir: string;
  /** Absolute path of the labeled-message file. */
  file: string;
  datasetVersion: string;
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimensions: number;
}

/**
 * SHA-256 over everything a stored corpus row depends on: the labeled file,
 * the seed catalogues it is understood against (regions, aliases, rules,
 * dictionaries, sources), the dataset version and the code and embedding
 * versions rows are stored under. Equal hashes mean a bootstrap would leave
 * every row unchanged, so startup can skip it without loading the embedding
 * model. A different hash only means "run the bootstrap": the bootstrap
 * itself compares rows by fingerprint, so a change that touches no row
 * stores nothing.
 */
export async function corpusInputsHash(inputs: CorpusInputs): Promise<string> {
  const hash = createHash('sha256');
  const part = (label: string, content: string | Buffer): void => {
    hash.update(`${label}\0${content.length}\0`);
    hash.update(content);
  };
  part(
    'versions',
    JSON.stringify({
      datasetVersion: inputs.datasetVersion,
      embeddingProvider: inputs.embeddingProvider,
      pipelineVersion: PROCESSING_PIPELINE_VERSION,
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      ...currentRagCompatibility({
        embeddingModel: inputs.embeddingModel,
        embeddingDimensions: inputs.embeddingDimensions,
      }),
    }),
  );
  part('labeled-messages', await readFile(inputs.file));
  const catalogues = (await readdir(inputs.seedDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  for (const name of catalogues) {
    part(name, await readFile(join(inputs.seedDir, name)));
  }
  return hash.digest('hex');
}
