import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BaseChatModelParams,
  type BindToolsInput,
} from '@langchain/core/language_models/chat_models';
import type { BaseLanguageModelInput } from '@langchain/core/language_models/base';
import {
  AIMessage,
  AIMessageChunk,
  type BaseMessage,
} from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';
import type { Runnable } from '@langchain/core/runnables';

export type ScriptedReply = (
  messages: BaseMessage[],
  options: BaseChatModelCallOptions,
) => BaseMessage | Promise<BaseMessage>;

/**
 * Offline `BaseChatModel` for specs: every call is answered by the scripted
 * reply function. It supports `bindTools`, so LangChain's default
 * `withStructuredOutput` (tool calling) works on it unchanged. `fields`
 * takes the usual model params, for example `callbacks` with a
 * `TraceCapture` to see the run name, tags and metadata of each call.
 */
export class ScriptedChatModel extends BaseChatModel {
  readonly calls: Array<{
    messages: BaseMessage[];
    options: BaseChatModelCallOptions;
  }> = [];
  readonly boundTools: BindToolsInput[][] = [];

  constructor(
    private readonly reply: ScriptedReply,
    fields: BaseChatModelParams = {},
  ) {
    super(fields);
  }

  _llmType(): string {
    return 'scripted';
  }

  override bindTools(
    tools: BindToolsInput[],
  ): Runnable<
    BaseLanguageModelInput,
    AIMessageChunk,
    BaseChatModelCallOptions
  > {
    this.boundTools.push(tools);
    return this;
  }

  async _generate(
    messages: BaseMessage[],
    options: this['ParsedCallOptions'],
  ): Promise<ChatResult> {
    this.calls.push({ messages, options });
    const message = await this.reply(messages, options);
    return {
      generations: [{ message, text: textOf(message) }],
    };
  }
}

/**
 * An answer that calls the structured-output tool `extract` with `args`. It
 * is an `AIMessageChunk` because LangChain's default tool-call output parser
 * accepts only chunks.
 */
export function structuredToolReply(
  args: Record<string, unknown>,
  fields: Partial<Pick<AIMessage, 'response_metadata' | 'usage_metadata'>> = {},
): AIMessageChunk {
  return new AIMessageChunk({
    content: '',
    tool_calls: [{ id: 'call-1', name: 'extract', args, type: 'tool_call' }],
    ...fields,
  });
}

/** An answer that calls the tool `name` with `args` (agent tool rounds). */
export function toolCallReply(
  name: string,
  args: Record<string, unknown>,
  id = `call-${name}`,
): AIMessageChunk {
  return new AIMessageChunk({
    content: '',
    tool_calls: [{ id, name, args, type: 'tool_call' }],
  });
}

function textOf(message: BaseMessage): string {
  return typeof message.content === 'string' ? message.content : '';
}
