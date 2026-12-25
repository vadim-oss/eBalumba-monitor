import {
  AiModelProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
} from '../interfaces/ai-model.provider';

/** The primary provider while AI_ENABLED=false: every call is rejected. */
export class DisabledAiModelProvider implements AiModelProvider {
  readonly name = 'disabled';
  readonly model = 'none';

  generateStructured<T>(
    _request: StructuredGenerationRequest<unknown>,
  ): Promise<StructuredGenerationResult<T>> {
    return Promise.reject(
      new Error('AI is disabled. Enable AI_ENABLED and configure a provider.'),
    );
  }
}
