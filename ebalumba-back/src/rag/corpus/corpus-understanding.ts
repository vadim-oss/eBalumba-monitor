import type { AppConfig } from '../../common/config/app-config.service';
import { MessageOrigin, SourceType } from '../../common/enums';
import type { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { DeterministicExtractionNode } from '../../processing/nodes/deterministic-extraction.node';
import { LinkClaimsNode } from '../../processing/nodes/link-claims.node';
import {
  LoadReplyContextNode,
  type ReplyContextChainLoader,
} from '../../processing/nodes/load-reply-context.node';
import { LookupAliasesNode } from '../../processing/nodes/lookup-aliases.node';
import { MessageSemanticsNode } from '../../processing/nodes/message-semantics.node';
import { NormalizeMessageNode } from '../../processing/nodes/normalize-message.node';
import {
  runNode,
  type PipelineNode,
} from '../../processing/nodes/pipeline-node';
import { ResolveLocationNode } from '../../processing/nodes/resolve-location.node';
import {
  assembleReplyChain,
  type ReplyChainLookup,
  type ReplyChainSqlRow,
} from '../../processing/reply-context-chain';
import { ProcessingState } from '../../processing/state/processing-state';
import { Source } from '../../source/entities/source.entity';

/** The seeded source a labeled message was posted by, as the pipeline reads it. */
export interface CorpusSourceProfile {
  externalId: string;
  type: SourceType;
  trustWeight: number;
  isOfficial: boolean;
  defaultRegionId: string | null;
}

/** One labeled message as it arrives: its stored ids, text and source. */
export interface CorpusMessage {
  rawMessageId: string;
  /** Stored source the dataset messages of this seeded source live under. */
  datasetSourceId: string;
  externalMessageId: string;
  replyToExternalMessageId: string | null;
  text: string;
  publishedAt: Date;
  source: CorpusSourceProfile;
}

/**
 * The deterministic front of the understanding graph for a labeled message:
 * normalisation, source semantics, reply context, rule extraction, alias
 * lookup, location resolution and deterministic claim linking, run by the
 * same node classes as live processing. Nothing after them runs (no contract,
 * Local RAG, LLM or agent): the reviewer's label takes their place.
 *
 * Reply ancestors come from the labeled file itself (earlier rows of the same
 * source), assembled by the same chain builder the database lookup uses, so
 * nothing has to be stored before a file is validated.
 */
export class CorpusUnderstanding {
  private readonly lookupAliases: LookupAliasesNode;
  private readonly nodes: PipelineNode[];
  private readonly ancestors = new Map<string, CorpusMessage>();

  constructor(
    aliasIndex: LocationAliasIndexService,
    private readonly appConfig: AppConfig,
  ) {
    this.lookupAliases = new LookupAliasesNode(aliasIndex);
    // The reply chain comes from the file's own rows, not the database.
    const replyContext: ReplyContextChainLoader = {
      loadReplyContextChain: (raw: RawMessage) =>
        Promise.resolve(this.replyChainOf(raw)),
    };
    this.nodes = [
      new NormalizeMessageNode(),
      new MessageSemanticsNode(),
      new LoadReplyContextNode(replyContext, this.lookupAliases),
      new DeterministicExtractionNode(),
      this.lookupAliases,
      new ResolveLocationNode(aliasIndex),
      new LinkClaimsNode(appConfig),
    ];
  }

  /** Understands one message; it becomes a reply ancestor for later ones. */
  async understand(message: CorpusMessage): Promise<ProcessingState> {
    const raw = rawMessageOf(message);
    let state = new ProcessingState(raw);
    state.message.origin = MessageOrigin.BULK;
    state.message.source = sourceOf(message.source);
    state.message.sourceType = message.source.type;
    state.message.sourceWeight = message.source.trustWeight;
    state.message.sourceIsOfficial = message.source.isOfficial;
    state.message.defaultRegionId = message.source.defaultRegionId;
    for (const node of this.nodes) {
      state = await runNode(node, state);
    }
    this.ancestors.set(ancestorKey(message), message);
    return state;
  }

  /** The chain the reply-context SQL would return for these rows. */
  private replyChainOf(raw: RawMessage): ReplyChainLookup {
    const rows: ReplyChainSqlRow[] = [];
    const maxDepth = this.appConfig.processing.replyContextMaxDepth();
    const visited = new Set<string>();
    let parentId = raw.replyToExternalMessageId;
    for (let depth = 1; parentId && depth <= maxDepth; depth += 1) {
      const parent = this.ancestors.get(`${raw.sourceId}:${parentId}`);
      if (!parent) {
        if (depth === 1) {
          rows.push(missingSeedRow(parentId));
        }
        break;
      }
      visited.add(parent.rawMessageId);
      rows.push({
        ...ancestorRow(parent, depth),
        visited: [...visited],
        nextStop: this.nextStop(raw.sourceId, parent, visited, depth),
      });
      parentId = parent.replyToExternalMessageId;
    }
    return assembleReplyChain(rows, {
      maxDepth,
      maxChars: this.appConfig.processing.replyContextMaxChars(),
    });
  }

  private nextStop(
    sourceId: string,
    parent: CorpusMessage,
    visited: Set<string>,
    depth: number,
  ): ReplyChainSqlRow['nextStop'] {
    if (!parent.replyToExternalMessageId) {
      return 'ROOT';
    }
    const next = this.ancestors.get(
      `${sourceId}:${parent.replyToExternalMessageId}`,
    );
    if (!next) {
      return 'MISSING';
    }
    if (visited.has(next.rawMessageId)) {
      return 'CYCLE';
    }
    return depth >= this.appConfig.processing.replyContextMaxDepth()
      ? 'MAX_DEPTH'
      : 'CONTINUE';
  }
}

function ancestorKey(message: CorpusMessage): string {
  return `${message.datasetSourceId}:${message.externalMessageId}`;
}

function ancestorRow(
  parent: CorpusMessage,
  depth: number,
): Omit<ReplyChainSqlRow, 'visited' | 'nextStop'> {
  return {
    id: parent.rawMessageId,
    externalMessageId: parent.externalMessageId,
    replyToExternalMessageId: parent.replyToExternalMessageId,
    text: parent.text,
    publishedAt: parent.publishedAt,
    processingStatus: 'PROCESSED',
    textHash: null,
    depth,
    seedStop: null,
  };
}

function missingSeedRow(externalMessageId: string): ReplyChainSqlRow {
  return {
    id: null,
    externalMessageId,
    replyToExternalMessageId: null,
    text: null,
    publishedAt: null,
    processingStatus: null,
    textHash: null,
    depth: 1,
    seedStop: 'MISSING',
    nextStop: null,
    visited: [],
  };
}

/** The raw message as the pipeline reads it; it is never stored from here. */
function rawMessageOf(message: CorpusMessage): RawMessage {
  return Object.assign(new RawMessage(), {
    id: message.rawMessageId,
    sourceId: message.datasetSourceId,
    externalMessageId: message.externalMessageId,
    replyToExternalMessageId: message.replyToExternalMessageId,
    text: message.text,
    normalizedText: null,
    textHash: null,
    publishedAt: message.publishedAt,
    editedAt: null,
    receivedAt: message.publishedAt,
    ingestOrigin: MessageOrigin.BULK,
    rawPayload: null,
  });
}

/** The seeded source as the semantics node reads it (namespace, emoji). */
function sourceOf(profile: CorpusSourceProfile): Source {
  return Object.assign(new Source(), {
    externalId: profile.externalId,
    type: profile.type,
    trustWeight: profile.trustWeight,
    isOfficial: profile.isOfficial,
    defaultRegionId: profile.defaultRegionId,
    signatures: [],
  });
}
