import type { SourceType } from '../../common/enums';
import { RawIncomingMessage } from './raw-incoming-message.interface';

export type RawMessageHandler = (message: RawIncomingMessage) => Promise<void>;

/**
 * - `disabled`: switched off by its environment switch.
 * - `stopped`: not started (or stopped on shutdown).
 * - `starting`: connecting or backfilling.
 * - `running`: delivering messages.
 * - `idle`: started, but there is nothing to follow (no configured source).
 * - `failed`: gave up (invalid configuration, no authorization, connection
 *   not possible); only a restart starts it again.
 */
export type SourceAdapterState =
  'disabled' | 'stopped' | 'starting' | 'running' | 'idle' | 'failed';

export interface SourceAdapterStatus {
  state: SourceAdapterState;
  /** Why the adapter is in this state, when that is not obvious. */
  detail: string | null;
}

/**
 * A networked source that pushes raw messages into ingestion. Sources fed
 * over HTTP (`HTTP_API`, through the demo ingestion endpoints) need no
 * adapter.
 */
export interface SourceAdapter {
  readonly sourceType: SourceType;
  /** Environment switch that turns the adapter on, named in the boot summary. */
  readonly enabledBy: string;
  enabled(): boolean;
  /** Connects and starts delivering messages (including missed ones) to `handler`. */
  start(handler: RawMessageHandler): Promise<void>;
  stop(): Promise<void>;
  /** Current state, reported by `GET /health`. */
  status(): SourceAdapterStatus;
}
