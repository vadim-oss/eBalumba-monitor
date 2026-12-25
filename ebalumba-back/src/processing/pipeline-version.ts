/**
 * Version stamp of the understanding pipeline, stored on every understanding
 * run and on the labeled corpus rows derived from runs. Bump it whenever a
 * change makes earlier runs incomparable with new ones: a node or edge of
 * the graph, a dictionary or alias rule that changes what the deterministic
 * steps extract, the claim snapshot layout, or the RAG capture / corpus
 * plan compatibility (the corpus plan and revalidation record it to tell
 * rows built by an older pipeline apart).
 */
export const PROCESSING_PIPELINE_VERSION = '11';
