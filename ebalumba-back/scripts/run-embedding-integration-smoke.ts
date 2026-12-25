import { runEmbeddingIntegrationSmoke } from '../src/ai/testing/embedding-integration-smoke';

runEmbeddingIntegrationSmoke()
  .then(() => {
    process.stdout.write('embedding integration smoke passed\n');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
