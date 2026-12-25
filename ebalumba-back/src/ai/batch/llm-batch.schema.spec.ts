import { z } from 'zod';
import {
  BatchItemSchemaError,
  itemJsonSchema,
  llmBatchModelJsonSchema,
  llmBatchParseSchema,
  promptItemSchema,
} from './llm-batch.schema';

const withEvidence = z.object({
  value: z.string(),
  evidence: z.string(),
});
const withoutEvidence = z.object({
  value: z.string(),
  evidence: z.string().optional(),
});

describe('llm batch item schema', () => {
  it('keeps the exact item schema inside the model envelope', () => {
    const item = promptItemSchema({ responseSchema: withEvidence }, true);
    const envelope = llmBatchModelJsonSchema(item) as {
      required: string[];
      properties: {
        results: {
          items: {
            required: string[];
            properties: { result: Record<string, unknown> };
          };
        };
      };
    };
    expect(envelope.required).toEqual(['results']);
    expect(envelope.properties.results.items.required).toEqual([
      'requestId',
      'result',
    ]);
    expect(envelope.properties.results.items.properties.result).toEqual(
      itemJsonSchema(withEvidence),
    );
    expect(itemJsonSchema(withEvidence)).toMatchObject({
      required: ['value', 'evidence'],
    });
  });

  it('uses the no-evidence variant when evidence is disabled', () => {
    const item = promptItemSchema(
      {
        responseSchema: withEvidence,
        responseSchemaWithoutEvidence: withoutEvidence,
      },
      false,
    );
    expect(item).toBe(withoutEvidence);
    expect(itemJsonSchema(item)).toMatchObject({ required: ['value'] });
  });

  it('refuses a response schema that has no JSON Schema form', () => {
    const noJsonForm = z.object({ at: z.date() });
    expect(() => itemJsonSchema(noJsonForm)).toThrow(BatchItemSchemaError);
    expect(() => llmBatchModelJsonSchema(noJsonForm)).toThrow(
      /cannot be converted to JSON Schema/,
    );
  });

  it('lets parseSchema accept an invalid sibling result', () => {
    expect(
      llmBatchParseSchema().safeParse({
        results: [
          { requestId: 'a', result: { value: 1 } },
          { requestId: 'b', result: { value: 'ok' } },
        ],
      }).success,
    ).toBe(true);
  });
});
