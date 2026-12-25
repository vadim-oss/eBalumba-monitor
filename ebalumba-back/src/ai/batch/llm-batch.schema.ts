import { z, type ZodTypeAny } from 'zod';

export function promptItemSchema(
  prompt: {
    responseSchema: ZodTypeAny;
    responseSchemaWithoutEvidence?: ZodTypeAny;
  },
  includeEvidence: boolean,
): ZodTypeAny {
  if (includeEvidence) {
    return prompt.responseSchema;
  }
  return prompt.responseSchemaWithoutEvidence ?? prompt.responseSchema;
}

/**
 * The batch envelope as parsed: each item's `result` is accepted as is and
 * validated per item afterwards, so one invalid item does not reject the
 * whole batch.
 */
export function llmBatchParseSchema(): ZodTypeAny {
  return z.object({
    results: z.array(
      z.object({
        requestId: z.string(),
        result: z.unknown().optional(),
      }),
    ),
  });
}

export function llmBatchModelJsonSchema(
  itemSchema: ZodTypeAny,
): Record<string, unknown> {
  const itemJson = itemJsonSchema(itemSchema);
  return {
    type: 'object',
    additionalProperties: false,
    required: ['results'],
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['requestId', 'result'],
          properties: {
            requestId: { type: 'string' },
            result: itemJson,
          },
        },
      },
    },
  };
}

/**
 * The JSON Schema of one batch item. A prompt response schema that cannot be
 * expressed as JSON Schema is a programming error in the prompt definition,
 * so it fails loudly instead of sending the model an untyped envelope.
 */
export function itemJsonSchema(
  itemSchema: ZodTypeAny,
): Record<string, unknown> {
  try {
    return z.toJSONSchema(itemSchema);
  } catch (error) {
    throw new BatchItemSchemaError(error);
  }
}

export class BatchItemSchemaError extends Error {
  constructor(cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(
      `The prompt response schema cannot be converted to JSON Schema for batching: ${detail}`,
      { cause: cause instanceof Error ? cause : undefined },
    );
    this.name = 'BatchItemSchemaError';
  }
}
