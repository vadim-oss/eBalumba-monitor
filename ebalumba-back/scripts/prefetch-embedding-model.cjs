'use strict';

/**
 * Downloads a local embedding model into a cache directory and embeds one
 * sentence with it, so a Docker image ships the model (no download at boot,
 * no network needed) and a broken native runtime fails the image build
 * rather than the first boot.
 *
 * The vector must have EXPECTED_DIMENSIONS values, the width of the
 * pgvector column (DEFAULT_EMBEDDING_DIMENSIONS in src/rag/rag.constants.ts;
 * src/ai/embeddings/embedding-image.spec.ts keeps the two equal): a model of
 * another width fails the build instead of every insert.
 *
 * Usage: node scripts/prefetch-embedding-model.cjs <cache-dir> <model-id>
 */
const EXPECTED_DIMENSIONS = 384;
const [cacheDir, model] = process.argv.slice(2);
if (!cacheDir || !model) {
  console.error(
    'usage: node scripts/prefetch-embedding-model.cjs <cache-dir> <model-id>',
  );
  process.exit(2);
}

void (async () => {
  const transformers = await import('@xenova/transformers');
  transformers.env.cacheDir = cacheDir;
  transformers.env.allowLocalModels = true;
  const extract = await transformers.pipeline('feature-extraction', model);
  const output = await extract('passage: embedding model prefetch', {
    pooling: 'mean',
    normalize: true,
  });
  if (output.data.length !== EXPECTED_DIMENSIONS) {
    throw new Error(
      `${model} produced ${output.data.length} dimensions; the pgvector column holds ${EXPECTED_DIMENSIONS}`,
    );
  }
  console.log(
    `${model}: ${output.data.length} dimensions, cached in ${cacheDir}`,
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
