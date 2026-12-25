import { UnknownSemanticRole } from '../../common/enums';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { validateUnknownMentions } from './validate-unknown-mentions';
import { NICKNAME_GOLDEN_POSITIVE } from '../../rag/dataset/golden-families';

describe('validateUnknownMentions', () => {
  it('accepts an exact current-message MODEL span', () => {
    const text = NICKNAME_GOLDEN_POSITIVE;
    const start = text.indexOf('Beast');
    const state = new ProcessingState({
      id: 'raw-1',
      text,
      sourceId: 's1',
    } as RawMessage);
    state.normalization.text = text;
    const result = validateUnknownMentions(
      [
        {
          text: 'Beast',
          start,
          end: start + 'Beast'.length,
          semanticRole: UnknownSemanticRole.MODEL,
          predictedThreatType: null,
          confidence: 0.8,
          evidence: 'nickname of a named storm system',
        },
      ],
      state,
    );
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]?.normalizedText).toBeTruthy();
    expect(result.rejected).toBe(0);
  });

  it('rejects a hallucinated span that is not in the current message', () => {
    const text = NICKNAME_GOLDEN_POSITIVE;
    const state = new ProcessingState({
      id: 'raw-1',
      text,
      sourceId: 's1',
    } as RawMessage);
    state.normalization.text = text;
    const result = validateUnknownMentions(
      [
        {
          text: 'Thunderhead',
          start: 0,
          end: 11,
          semanticRole: UnknownSemanticRole.MODEL,
          predictedThreatType: null,
          confidence: 0.9,
          evidence: 'hallucinated',
        },
      ],
      state,
    );
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toBe(1);
  });
});
