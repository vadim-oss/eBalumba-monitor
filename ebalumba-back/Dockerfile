# Debian (glibc) rather than Alpine (musl): the local embedding model runs on
# onnxruntime-node, whose prebuilt binaries need glibc.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

# The local embedding model is fetched at build time into its own layer, so
# the container never downloads it (first boot stays fast and works offline).
# Must match DEFAULT_EMBEDDING_MODEL (checked by embedding-image.spec.ts).
FROM deps AS model
ARG EMBEDDING_MODEL=Xenova/multilingual-e5-small
COPY scripts/prefetch-embedding-model.cjs scripts/
RUN node scripts/prefetch-embedding-model.cjs /app/models "$EMBEDDING_MODEL"

FROM deps AS build
COPY . .
RUN npm run build

# The runtime runs as the unprivileged `node` user of the base image. Code
# and seeds stay root-owned (read-only for the app); the user owns only what
# the app and its CLI write: the embedding cache (a model other than the
# prefetched one is downloaded there), `logs/` for
# LOG_FILE_PATH=logs/backend.log and `reports/`, the default output of the
# CLI commands (`rag:eval`, `rag:corpus:revalidate`, `rag:shadow:replay`).
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
# Listen on every interface of the container; publish the port to choose who reaches it.
ENV HOST=0.0.0.0
ENV AI_EMBEDDING_CACHE_DIR=/app/models
COPY package*.json ./
RUN npm ci --omit=dev \
  && mkdir -p logs reports \
  && chown node:node logs reports
COPY --from=model --chown=node:node /app/models ./models
COPY --from=build /app/dist ./dist
COPY seeds ./seeds
USER node
EXPOSE 4100
# The slim image has no curl: Node's fetch asks /api/v1/health, which answers
# 503 while the database is unreachable. The start period covers the first
# boot (migrations, seeds, the labeled RAG corpus).
HEALTHCHECK --interval=15s --timeout=5s --start-period=300s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4100) + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
