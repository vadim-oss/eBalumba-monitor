import { RagDatasetQuality } from '../../common/enums';
import { isVerifiedImportRow } from './dataset-integrity-gate';
import {
  NICKNAME_GOLDEN_FAMILY,
  NICKNAME_GOLDEN_FAMILY_ID,
  NICKNAME_SURFACE,
  unknownTermSpansAccurate,
} from './golden-families';
import { RAG_DATASET_SPLIT_CORPUS } from '../rag.constants';
import { extractThreatMentions } from '../../processing/dictionaries/threat-keywords';
import { loadThreatDetectionRuleSeeds } from '../../threat/detection/threat-detection-rule.loader';
import { normalizeMessageText } from '../../processing/nodes/normalize-message.node';

describe('nickname golden holdout family isolation', () => {
  it('keeps the four control messages only in GOLDEN_HOLDOUT', () => {
    for (const row of NICKNAME_GOLDEN_FAMILY) {
      expect(row.quality).toBe(RagDatasetQuality.GOLDEN_HOLDOUT);
      expect(
        isVerifiedImportRow(
          {
            quality: row.quality,
            split: row.split,
            reviewed: row.reviewed,
          },
          true,
        ),
      ).toBe(false);
    }
    expect(NICKNAME_GOLDEN_FAMILY.map((row) => row.family)).toEqual(
      Array(4).fill(NICKNAME_GOLDEN_FAMILY_ID),
    );
  });

  it('does not add the nickname to runtime rules, seeds, or model aliases', () => {
    const needles = [NICKNAME_SURFACE.toLocaleLowerCase('en')];
    const blob = JSON.stringify(
      loadThreatDetectionRuleSeeds(),
    ).toLocaleLowerCase('en');
    for (const needle of needles) {
      expect(blob).not.toContain(needle);
    }
    const positive = normalizeMessageText(
      NICKNAME_GOLDEN_FAMILY[0]?.text ?? '',
    ).normalizedText;
    const mentions = extractThreatMentions(positive);
    expect(
      mentions.some(
        (mention) =>
          mention.text.includes('beast') ||
          mention.mentionedModels.some((model) =>
            model.toLocaleLowerCase('en').includes('beast'),
          ),
      ),
    ).toBe(false);
  });

  it('scores unknown-term spans and negative threat-event labels', () => {
    expect(NICKNAME_GOLDEN_FAMILY).toHaveLength(4);
    for (const row of NICKNAME_GOLDEN_FAMILY) {
      expect(
        unknownTermSpansAccurate(row.text, row.expectedUnknownMentions),
      ).toBe(true);
      if (row.familyRole !== 'positive') {
        expect(row.expectedThreatEvent).toBe(false);
        expect(row.expectedDecision).toBe('NON_ACTIONABLE');
      }
    }
    expect(RAG_DATASET_SPLIT_CORPUS).toBe('VERIFIED_CORPUS');
  });
});
