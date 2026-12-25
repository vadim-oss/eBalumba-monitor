import { SourceType } from '../../common/enums';
import {
  loadMessageStructureContractSeeds,
  loadSourceMessageStructureContractSeeds,
  MessageStructureContractSeedError,
  parseContractBindings,
  parseContractDefinitions,
} from './message-structure-contract.loader';

const TELEGRAM_LINK = 'https://t.me';

describe('message structure contract seed loader', () => {
  it('rejects an unknown parserKey', () => {
    expect(() =>
      parseContractDefinitions([
        {
          code: 'X',
          version: '1',
          parserKey: 'not-a-parser',
          parserVersion: '1',
          outputSchemaVersion: '1',
          config: {},
        },
      ]),
    ).toThrow(MessageStructureContractSeedError);
  });

  it('rejects an unknown placeholder', () => {
    expect(() =>
      parseContractDefinitions([
        {
          code: 'X',
          version: '1',
          parserKey: 'header_body',
          parserVersion: '1',
          outputSchemaVersion: '1',
          config: {
            headerTemplates: ['{TARGET} {UNKNOWN_SLOT}'],
            bodyTemplates: ['{THREAT_PHRASE}'],
            threatPhrases: [
              {
                phrases: ['wildfire'],
                kind: 'THREAT',
                threatType: 'WILDFIRE',
                action: 'START',
              },
            ],
          },
        },
      ]),
    ).toThrow(MessageStructureContractSeedError);
  });

  it('rejects an unsupported outputSchemaVersion', () => {
    expect(() =>
      parseContractDefinitions([
        {
          code: 'X',
          version: '1',
          parserKey: 'compact_target',
          parserVersion: '1',
          outputSchemaVersion: '99',
          config: {
            templates: ['{THREAT_PHRASE} near {TARGET}'],
            threatPhrases: [
              {
                phrases: ['wildfire'],
                kind: 'THREAT',
                threatType: 'WILDFIRE',
                action: 'START',
              },
            ],
          },
        },
      ]),
    ).toThrow(/unsupported/);
  });

  it('rejects UNKNOWN threatType mappings', () => {
    expect(() =>
      parseContractDefinitions([
        {
          code: 'X',
          version: '1',
          parserKey: 'compact_target',
          parserVersion: '1',
          outputSchemaVersion: '1',
          config: {
            templates: ['{THREAT_PHRASE} near {TARGET}'],
            threatPhrases: [
              {
                phrases: ['wildfire'],
                kind: 'THREAT',
                threatType: 'UNKNOWN',
                action: 'START',
              },
            ],
          },
        },
      ]),
    ).toThrow(MessageStructureContractSeedError);
  });

  it('normalizes Telegram channel ids and keeps other source ids as written', () => {
    const seeds = parseContractBindings([
      {
        sourceType: 'TELEGRAM',
        sourceExternalId: `${TELEGRAM_LINK}/ArcadiaWire`,
        contractCode: 'WIRE_STATUS_V1',
        contractVersion: '1',
        enabled: true,
      },
      {
        sourceType: 'HTTP_API',
        sourceExternalId: 'arcadia-emergency-wire',
        contractCode: 'WIRE_STATUS_V1',
        contractVersion: '1',
        enabled: true,
      },
    ]);
    expect(seeds).toEqual([
      {
        sourceType: SourceType.TELEGRAM,
        sourceExternalId: 'arcadiawire',
        contractCode: 'WIRE_STATUS_V1',
        contractVersion: '1',
        enabled: true,
        priorityOverride: null,
      },
      {
        sourceType: SourceType.HTTP_API,
        sourceExternalId: 'arcadia-emergency-wire',
        contractCode: 'WIRE_STATUS_V1',
        contractVersion: '1',
        enabled: true,
        priorityOverride: null,
      },
    ]);
  });

  it.each([
    ['a snake_case key', { parser_key: 'compact_target' }],
    ['a string boolean', { enabled: 'true' }],
  ])('rejects a definition with %s', (_case, overrides) => {
    expect(() =>
      parseContractDefinitions([
        {
          code: 'X',
          version: '1',
          parserKey: 'compact_target',
          config: {},
          ...overrides,
        },
      ]),
    ).toThrow(MessageStructureContractSeedError);
  });

  it('rejects a binding with an alternative external id spelling', () => {
    expect(() =>
      parseContractBindings([
        {
          sourceType: 'HTTP_API',
          externalId: 'arcadia-emergency-wire',
          contractCode: 'WIRE_STATUS_V1',
          contractVersion: '1',
        },
      ]),
    ).toThrow(/sourceExternalId|externalId/);
  });

  it('rejects a binding without a known source type', () => {
    expect(() =>
      parseContractBindings([
        {
          sourceType: 'FAX',
          sourceExternalId: 'arcadia-emergency-wire',
          contractCode: 'WIRE_STATUS_V1',
          contractVersion: '1',
        },
      ]),
    ).toThrow(MessageStructureContractSeedError);
  });

  it('loads the seeded wire contracts and their bindings', () => {
    expect(
      loadMessageStructureContractSeeds().map((seed) => seed.code),
    ).toEqual([
      'WIRE_STATUS_V1',
      'WIRE_HEADER_LIST_V1',
      'WIRE_OFFICIAL_RELAY_V1',
    ]);
    expect(
      loadSourceMessageStructureContractSeeds().map((seed) => [
        seed.sourceType,
        seed.sourceExternalId,
      ]),
    ).toEqual([
      [SourceType.HTTP_API, 'arcadia-emergency-wire'],
      [SourceType.HTTP_API, 'arcadia-emergency-wire'],
      [SourceType.HTTP_API, 'arcadia-emergency-wire'],
    ]);
  });
});
