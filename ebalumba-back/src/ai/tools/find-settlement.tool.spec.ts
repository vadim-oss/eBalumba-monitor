import type { Repository } from 'typeorm';
import { AliasKind, RegionType } from '../../common/enums';
import type { LocationAlias } from '../../geo/entities/location-alias.entity';
import type { Region } from '../../geo/entities/region.entity';
import {
  FindSettlementInput,
  FindSettlementTool,
} from './find-settlement.tool';
import { WESTMOOR, regionFinder } from './testing/region-fixtures';
import { AGENT_TOOL_MAX_ROWS } from './agent-tool';

interface FindCall {
  where: Record<string, unknown>;
}

function toolWith(
  aliases: Partial<LocationAlias>[],
  communities: Region[] = [],
) {
  const aliasFind = jest.fn(async (options: FindCall) => {
    void options;
    return aliases;
  });
  const byId = regionFinder();
  const regionFind = jest.fn(async (options: FindCall) =>
    options.where.type === RegionType.COMMUNITY
      ? communities
      : byId(options as never),
  );
  const tool = new FindSettlementTool(
    { find: aliasFind } as unknown as Repository<LocationAlias>,
    { find: regionFind } as unknown as Repository<Region>,
  );
  return { tool, aliasFind };
}

function phrasePattern(call: FindCall): string {
  return (call.where.phrase as { value: string }).value;
}

describe('FindSettlementTool', () => {
  it('reports a settlement as a SETTLEMENT alias of its community', async () => {
    const { tool, aliasFind } = toolWith([
      {
        phrase: 'Millbrook',
        regionId: WESTMOOR.id,
        settlementPlaceType: 'village',
        isCommunityCenter: false,
      },
    ]);

    await expect(tool.execute({ name: 'Millbrook' })).resolves.toEqual([
      {
        name: 'Millbrook',
        match: 'settlement',
        settlementKind: 'village',
        isCommunityCenter: false,
        communityId: WESTMOOR.id,
        communityName: 'Westmoor',
        districtName: 'Westmoor District',
        stateName: 'Westhaven',
      },
    ]);
    const [call] = aliasFind.mock.calls[0];
    expect(call.where.kind).toBe(AliasKind.SETTLEMENT);
    expect(phrasePattern(call)).toBe('%Millbrook%');
  });

  it('also matches community names', async () => {
    const { tool } = toolWith([], [WESTMOOR]);
    await expect(tool.execute({ name: 'westmoor' })).resolves.toEqual([
      expect.objectContaining({
        name: 'Westmoor',
        match: 'community',
        communityId: WESTMOOR.id,
        stateName: 'Westhaven',
      }),
    ]);
  });

  it('keeps community matches within the row limit when settlements fill it', async () => {
    const settlements = Array.from(
      { length: AGENT_TOOL_MAX_ROWS },
      (_, index) => ({
        phrase: `Westmoor Hollow ${index}`,
        regionId: WESTMOOR.id,
        settlementPlaceType: 'village',
        isCommunityCenter: false,
      }),
    );
    const { tool } = toolWith(settlements, [WESTMOOR]);

    const matches = await tool.execute({ name: 'westmoor' });

    expect(matches).toHaveLength(AGENT_TOOL_MAX_ROWS);
    expect(matches.slice(0, 2).map((match) => match.match)).toEqual([
      'settlement',
      'community',
    ]);
  });

  it('escapes LIKE wildcards in the name', async () => {
    const { tool, aliasFind } = toolWith([]);
    await tool.execute({ name: '50%_off' });
    expect(phrasePattern(aliasFind.mock.calls[0][0])).toBe('%50\\%\\_off%');
  });

  it('rejects a too-short name in its schema', () => {
    expect(FindSettlementInput.safeParse({ name: 'a' }).success).toBe(false);
  });

  it('is exposed as the find_settlement LangChain tool returning JSON', async () => {
    const { tool } = toolWith([]);
    const langchainTool = tool.asTool();
    expect(langchainTool.name).toBe('find_settlement');
    await expect(langchainTool.invoke({ name: 'Nowhere' })).resolves.toBe('[]');
  });
});
