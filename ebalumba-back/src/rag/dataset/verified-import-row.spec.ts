import { RagDatasetQuality } from '../../common/enums';
import { isVerifiedImportRow } from './dataset-integrity-gate';

describe('dataset import review source', () => {
  it('promotes reviewed VERIFIED corpus rows', () => {
    expect(
      isVerifiedImportRow(
        {
          quality: RagDatasetQuality.VERIFIED,
          reviewed: true,
          split: 'VERIFIED_CORPUS',
        },
        true,
      ),
    ).toBe(true);
  });

  it('does not promote siblings, golden, or unreviewed datasets', () => {
    expect(
      isVerifiedImportRow(
        {
          quality: RagDatasetQuality.SILVER,
          reviewed: false,
          split: 'VERIFIED_CORPUS',
        },
        true,
      ),
    ).toBe(false);
    expect(
      isVerifiedImportRow(
        {
          quality: RagDatasetQuality.VERIFIED,
          reviewed: true,
          split: 'GOLDEN_HOLDOUT',
        },
        true,
      ),
    ).toBe(false);
    expect(
      isVerifiedImportRow(
        {
          quality: RagDatasetQuality.VERIFIED,
          reviewed: true,
          split: 'VERIFIED_CORPUS',
        },
        false,
      ),
    ).toBe(false);
  });
});
