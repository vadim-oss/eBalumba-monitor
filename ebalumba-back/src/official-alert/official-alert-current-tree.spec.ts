import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import {
  OfficialAlertCoverageIndex,
  officialAlertPublicId,
} from './official-alert-coverage';
import { buildOfficialAlertCurrentTree } from './official-alert-current-tree';
import { OfficialRegionAlert } from './official-region-alert.interface';
import { coverageRegions } from './__fixtures__/coverage-regions';

const hierarchy = OfficialAlertCoverageIndex.fromRegions(coverageRegions());

function alert(
  regionCode: string,
  regionName: string,
  paintTargetCodes: string[],
): OfficialRegionAlert {
  return {
    regionCode,
    regionName,
    alertType: OfficialAlertType.SEVERE_WEATHER,
    alertLevel: OfficialAlertLevel.RED,
    color: '#FF6B6B',
    label: 'Severe weather warning',
    active: true,
    activeAlerts: [
      {
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.RED,
        lastUpdate: '2026-09-07T00:00:00.000Z',
      },
    ],
    paintTargetCodes,
    updatedAt: new Date('2026-09-07T00:00:00.000Z'),
    version: 1,
  };
}

describe('buildOfficialAlertCurrentTree', () => {
  it('nests district and community under an existing state row', () => {
    const tree = buildOfficialAlertCurrentTree(
      [
        alert('LAKESHIRE_HARBOUR', 'Lakeshire Harbour', ['LAKESHIRE_HARBOUR']),
        alert('LAKESHIRE', 'Lakeshire', ['LAKESHIRE']),
        alert('HARBOUR_DISTRICT', 'Harbour District', ['HARBOUR_DISTRICT']),
      ],
      hierarchy,
    );

    expect(tree).toHaveLength(1);
    expect(tree[0].regionName).toBe('Lakeshire');
    expect(tree[0].children.map((node) => node.regionName)).toEqual([
      'Harbour District',
    ]);
    expect(tree[0].children[0].children.map((node) => node.regionName)).toEqual(
      ['Lakeshire Harbour'],
    );
  });

  it('promotes a district to the first level when the state row is missing', () => {
    const tree = buildOfficialAlertCurrentTree(
      [
        alert('HARBOUR_DISTRICT', 'Harbour District', ['HARBOUR_DISTRICT']),
        alert('LAKESHIRE_HARBOUR', 'Lakeshire Harbour', ['LAKESHIRE_HARBOUR']),
      ],
      hierarchy,
    );

    expect(tree.map((node) => node.regionName)).toEqual(['Harbour District']);
    expect(tree[0].children.map((node) => node.regionName)).toEqual([
      'Lakeshire Harbour',
    ]);
  });

  it('does not invent a missing parent and does not skip to a grandparent', () => {
    const tree = buildOfficialAlertCurrentTree(
      [
        alert('LAKESHIRE', 'Lakeshire', ['LAKESHIRE']),
        alert('LAKESHIRE_HARBOUR', 'Lakeshire Harbour', ['LAKESHIRE_HARBOUR']),
      ],
      hierarchy,
    );

    expect(tree.map((node) => node.regionName)).toEqual([
      'Lakeshire',
      'Lakeshire Harbour',
    ]);
    expect(tree[0].children).toEqual([]);
  });

  it('resolves paintTargetRegionNames and skips codes without a region name', () => {
    const tree = buildOfficialAlertCurrentTree(
      [
        alert('HARBOUR_DISTRICT', 'Harbour District', [
          'HARBOUR_DISTRICT',
          'PIER_HEIGHTS',
          'ATLANTIS',
        ]),
      ],
      hierarchy,
    );

    expect(tree[0].paintTargetRegionNames).toEqual([
      'Harbour District',
      'Pier Heights',
    ]);
    expect(JSON.stringify(tree)).not.toContain('ATLANTIS');
  });

  it('exposes the public alert shape without provider codes', () => {
    const [node] = buildOfficialAlertCurrentTree(
      [alert('LAKESHIRE', 'Lakeshire', ['LAKESHIRE', 'LAKESHIRE_HARBOUR'])],
      hierarchy,
    );

    expect(node).toEqual({
      id: officialAlertPublicId('LAKESHIRE'),
      regionName: 'Lakeshire',
      alertType: OfficialAlertType.SEVERE_WEATHER,
      alertLevel: OfficialAlertLevel.RED,
      color: '#FF6B6B',
      label: 'Severe weather warning',
      active: true,
      updatedAt: '2026-09-07T00:00:00.000Z',
      version: 1,
      activeAlerts: [
        {
          type: OfficialAlertType.SEVERE_WEATHER,
          alertLevel: OfficialAlertLevel.RED,
          lastUpdate: '2026-09-07T00:00:00.000Z',
        },
      ],
      paintTargetRegionNames: ['Lakeshire', 'Lakeshire Harbour'],
      children: [],
    });
    expect(node).not.toHaveProperty('regionCode');
    expect(node).not.toHaveProperty('paintTargetCodes');
  });
});
