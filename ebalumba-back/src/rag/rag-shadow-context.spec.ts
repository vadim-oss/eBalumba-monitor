import { ClaimLocationSource } from '../common/enums';
import {
  allowlistFromPlaceholders,
  defaultRegionIdFromSnapshots,
} from './rag-shadow-context';

describe('shadow allowlist helpers', () => {
  it('groups CURRENT and REPLY placeholders and reads defaultRegionId from snapshot', () => {
    const allowlist = allowlistFromPlaceholders(
      {
        COMMUNITY_1_1: {
          regionId: 'current-1',
          provenance: ClaimLocationSource.CURRENT,
        },
        COMMUNITY_1_2: {
          regionId: 'reply-1',
          provenance: ClaimLocationSource.REPLY,
          replyRawMessageId: 'raw-parent',
          replyDepth: 1,
        },
      },
      'default-1',
    );
    expect([...allowlist.currentRegionIds]).toEqual(['current-1']);
    expect(allowlist.replyItems).toEqual([
      {
        rawMessageId: 'raw-parent',
        depth: 1,
        regionIds: new Set(['reply-1']),
      },
    ]);
    expect(allowlist.defaultRegionId).toBe('default-1');
    expect(
      defaultRegionIdFromSnapshots({
        currentMessageSnapshot: {
          defaultRegionId: 'from-current',
          sourceContext: { defaultRegionId: 'from-source' },
        },
      }),
    ).toBe('from-current');
  });
});
