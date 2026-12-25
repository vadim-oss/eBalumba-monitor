import { LinkedClaimItemSchema } from '../../ai/schemas/claim-linking.schema';
import { linkLabeledClaims } from './label-validation';
import {
  processingStateFromDataset,
  type DatasetAllowlists,
} from './fixtures/dataset-processing-state';
import {
  FIXTURE_COMMUNITY_PORT_ALDIN,
  FIXTURE_COUNTRY_ARCADIA,
  FIXTURE_SETTLEMENT_CALDERWICK,
  FIXTURE_STATE_SOUTHPORT,
} from './fixtures/test-alias-catalog';
import { RegionType } from '../../common/enums';

function allowlists(): DatasetAllowlists {
  return {
    currentRegionIds: [
      FIXTURE_COMMUNITY_PORT_ALDIN,
      FIXTURE_COUNTRY_ARCADIA,
      FIXTURE_STATE_SOUTHPORT,
      FIXTURE_SETTLEMENT_CALDERWICK,
    ],
    currentCandidates: [
      {
        regionId: FIXTURE_COMMUNITY_PORT_ALDIN,
        regionType: RegionType.COMMUNITY,
      },
      { regionId: FIXTURE_COUNTRY_ARCADIA, regionType: RegionType.COUNTRY },
      { regionId: FIXTURE_STATE_SOUTHPORT, regionType: RegionType.STATE },
      {
        regionId: FIXTURE_SETTLEMENT_CALDERWICK,
        regionType: RegionType.SETTLEMENT,
      },
    ],
    replyItems: [],
    defaultRegionId: null,
  };
}

function rowWithMentions(
  text: string,
  candidates: Array<{ regionId: string; regionType: string }>,
) {
  return {
    id: 'row-1',
    text,
    normalizedText: text,
    sourceId: 'src',
    locationMentions: candidates.map((candidate, index) => ({
      start: index,
      end: index + 1,
      text,
      resolvedRegionId: candidate.regionId,
      candidates: [candidate],
    })),
  };
}

describe('dataset label validation', () => {
  it('maps COUNTRY, STATE and SETTLEMENT onto the runtime location fields', () => {
    const country = link({
      content: {
        claims: [linked(FIXTURE_COUNTRY_ARCADIA, 'arcadia')],
      },
      allowlists: allowlists(),
      row: rowWithMentions('Severe storms across Arcadia', [
        { regionId: FIXTURE_COUNTRY_ARCADIA, regionType: RegionType.COUNTRY },
      ]),
    });
    expect(country.rejected).toEqual([]);
    expect(country.claims[0]?.location.countryId).toBe(FIXTURE_COUNTRY_ARCADIA);

    const state = link({
      content: { claims: [linked(FIXTURE_STATE_SOUTHPORT, 'southport')] },
      allowlists: allowlists(),
      row: rowWithMentions('Storm warning issued for all of Southport', [
        { regionId: FIXTURE_STATE_SOUTHPORT, regionType: RegionType.STATE },
      ]),
    });
    expect(state.rejected).toEqual([]);
    expect(state.claims[0]?.location.stateId).toBe(FIXTURE_STATE_SOUTHPORT);

    const settlement = link({
      content: {
        claims: [linked(FIXTURE_SETTLEMENT_CALDERWICK, 'calderwick')],
      },
      allowlists: allowlists(),
      row: rowWithMentions('Hail in Calderwick', [
        {
          regionId: FIXTURE_SETTLEMENT_CALDERWICK,
          regionType: RegionType.SETTLEMENT,
        },
      ]),
    });
    expect(settlement.rejected).toEqual([]);
    expect(settlement.claims[0]?.location.settlementId).toBe(
      FIXTURE_SETTLEMENT_CALDERWICK,
    );
  });

  it('rejects unknown and outside-allowlist regions with the runtime validator', () => {
    const unknown = link({
      content: { claims: [linked('not-in-catalog', 'port aldin')] },
      allowlists: allowlists(),
      row: rowWithMentions('High winds heading to Port Aldin', [
        {
          regionId: FIXTURE_COMMUNITY_PORT_ALDIN,
          regionType: RegionType.COMMUNITY,
        },
      ]),
    });
    expect(unknown.claims).toEqual([]);
    expect(unknown.rejected).toHaveLength(1);
  });
});

function link(input: {
  content: { claims: unknown[] };
  allowlists: DatasetAllowlists;
  row: Record<string, unknown>;
}) {
  const items = input.content.claims.map((item) =>
    LinkedClaimItemSchema.parse(item),
  );
  return linkLabeledClaims(
    items,
    processingStateFromDataset(input.row, input.allowlists),
  );
}

function linked(regionId: string, locationMentionText: string) {
  return {
    kind: 'THREAT',
    action: 'START',
    threatType: 'STORM_WIND',
    locationMentionText,
    regionId,
    evidenceText: 'x',
    relationConfidence: 0.9,
    reasoningSummary: 't',
    unresolved: false,
  };
}
