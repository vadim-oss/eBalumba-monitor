import { ChatPromptTemplate } from '@langchain/core/prompts';
import type { ZodType, ZodTypeAny } from 'zod';

/**
 * One versioned prompt: its text, its response contract and the input shape
 * its `template` renders. `TOutput` is carried by `responseSchema`; the
 * template is untyped, so `TInput` is pinned by the `input` marker, which is
 * never assigned and only exists so that `AiInvokeParams` type-checks the
 * input object against the prompt.
 */
export interface PromptDefinition<TInput, TOutput> {
  id: string;
  version: number;
  schemaVersion: string;
  systemPrompt?: string;
  template: ChatPromptTemplate;
  responseSchema: ZodType<TOutput>;
  responseSchemaWithoutEvidence?: ZodTypeAny;
  readonly input?: TInput;
}
