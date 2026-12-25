import { Inject, Injectable, Logger } from '@nestjs/common';
import { shouldLoadReplyContextChain } from '../claims/reply-context-routing';
import { RawMessageContextService } from '../raw-message-context.service';
import type { ProcessingState } from '../state/processing-state';
import { LookupAliasesNode } from './lookup-aliases.node';
import { PipelineNodeBase } from './pipeline-node';

/**
 * What the node reads from the reply context service; the bulk corpus path
 * answers it from the file's own rows instead of the database.
 */
export type ReplyContextChainLoader = Pick<
  RawMessageContextService,
  'loadReplyContextChain'
>;

/**
 * Loads the chain of earlier messages a reply refers to and looks up the
 * place names in each of them, so claims can borrow a location from the
 * conversation.
 */
@Injectable()
export class LoadReplyContextNode extends PipelineNodeBase {
  readonly name = 'loadReplyContext';
  private readonly logger = new Logger(LoadReplyContextNode.name);

  constructor(
    @Inject(RawMessageContextService)
    private readonly rawMessageContext: ReplyContextChainLoader,
    private readonly lookupAliases: LookupAliasesNode,
  ) {
    super();
  }

  skipReason(state: ProcessingState): string | null {
    return shouldLoadReplyContextChain(state) ? null : 'not a reply';
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const lookup = await this.rawMessageContext.loadReplyContextChain(
      state.message.raw,
    );
    state.reply.parentStatus = lookup.status;
    state.reply.chain = lookup.chain;
    state.reply.stopReason = lookup.stopReason;
    state.reply.truncated = lookup.truncated;
    state.reply.totalChars = lookup.totalChars;
    state.reply.missingAncestor = lookup.missingAncestor;
    // Per message (and per reply row of a corpus bootstrap), so debug; the
    // run's reply-context snapshot keeps the same facts.
    this.logger.debug(
      JSON.stringify({
        event: 'reply_context_chain_loaded',
        rawMessageId: state.message.raw.id,
        loadedDepth: lookup.loadedDepth,
        loadedMessages: lookup.loadedMessages,
        totalChars: lookup.totalChars,
        stopReason: lookup.stopReason,
        missingAncestor: lookup.missingAncestor,
      }),
    );
    if (lookup.status !== 'resolved') {
      return state;
    }
    for (const item of state.reply.chain) {
      item.locationMentions = await this.lookupAliases.lookupMentions({
        text: item.text,
        sourceId: state.message.raw.sourceId,
        defaultRegionId: state.message.defaultRegionId,
      });
    }
    return state;
  }
}
