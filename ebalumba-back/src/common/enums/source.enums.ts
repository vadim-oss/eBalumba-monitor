/**
 * How a source delivers messages. TELEGRAM: read by the Telegram source
 * adapter. HTTP_API: pushed over HTTP (`POST /api/v1/demo/messages`); the
 * seeded sources use it. DATASET: synthetic sources of the labeled RAG corpus,
 * never live and never matched against message structure contracts.
 */
export enum SourceType {
  TELEGRAM = 'TELEGRAM',
  HTTP_API = 'HTTP_API',
  DATASET = 'DATASET',
}

export enum ProcessingStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
  SKIPPED = 'SKIPPED',
  MISSING_REPLY_CONTEXT = 'MISSING_REPLY_CONTEXT',
}

/**
 * Where a raw message came from: LIVE source traffic, or BULK (demo
 * ingestion, reprocessing, CLI) that is not limited by the freshness window
 * and uses its own LLM budget.
 */
export enum MessageOrigin {
  LIVE = 'LIVE',
  BULK = 'BULK',
}

export enum OfficialAlertType {
  UNKNOWN = 'UNKNOWN',
  SEVERE_WEATHER = 'SEVERE_WEATHER',
  FLOOD = 'FLOOD',
  WILDFIRE = 'WILDFIRE',
  HAZMAT = 'HAZMAT',
  RADIATION = 'RADIATION',
  INFO = 'INFO',
  CUSTOM = 'CUSTOM',
}

/**
 * Official alert severity. RED = the hazard affects the region itself,
 * YELLOW = a neighbouring or approaching hazard.
 */
export enum OfficialAlertLevel {
  RED = 'RED',
  YELLOW = 'YELLOW',
}

/** Client platforms the Flutter app is built for. */
export enum Platform {
  ANDROID = 'ANDROID',
  WINDOWS = 'WINDOWS',
}
