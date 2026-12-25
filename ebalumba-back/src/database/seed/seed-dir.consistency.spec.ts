import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  SeedOrigin,
  MessageClass,
  InfoHorizon,
  MovementDirection,
  RegionType,
  SignalKind,
  SourceType,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatType,
} from '../../common/enums';
import { parseDemoOfficialAlertTimeline } from '../../official-alert/providers/demo-official-alert-timeline';
import { validateParserConfig } from '../../processing/contracts/parser-config.schema';
import { getStructureParser } from '../../processing/contracts/parser-registry';
import { languageDictionarySchema } from '../../processing/dictionaries/language-dictionary';
import { THREAT_TYPE_PARENT } from '../../processing/dictionaries/threat-keywords';
import { validateThreatDetectionRule } from '../../threat/detection/threat-detection-rule.validation';
import { BACKEND_ROOT } from '../../common/backend-root';
import { readSeedJson, resolveSeedDir, resolveSeedFile } from './seed-files';
import { loadThreatTypeSeeds } from './threat-type-seed.loader';
import { Logger } from '@nestjs/common';
import { NICKNAME_GOLDEN_FAMILY } from '../../rag/dataset/golden-families';
import { planCorpus } from '../../rag/corpus/corpus-plan';
import { corpusSplitProblems } from '../../rag/corpus/corpus-split';
import { parseLabeledMessages } from '../../rag/corpus/labeled-message';
import {
  labeledMessagesSeedText,
  seededCorpusPlanContext,
} from '../../rag/corpus/testing/seeded-corpus-context';

const HAZARD_TYPES = Object.values(ThreatType);

const hazardType = z.enum(ThreatType);
const phrase = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), 'untrimmed');
const lowerPhrase = phrase.refine(
  (value) => value === value.toLocaleLowerCase('en'),
  'not_lower_case',
);

const regionFeatureSchema = z.object({
  type: z.literal('Feature'),
  properties: z.object({
    code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    name: phrase,
    type: z.enum(RegionType),
  }),
});

const aliasSchema = z
  .object({
    phrase,
    regionCode: z.string(),
    kind: z.enum([
      'NAME',
      'NICKNAME',
      'ABBREVIATION',
      'COLLOQUIAL',
      'MISSPELLING',
    ]),
    confidence: z.number().gt(0).max(1),
  })
  .strict();

const ruleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9.-]+$/),
    expression: phrase,
    matchType: z.enum(ThreatDetectionMatchType),
    kind: z.enum(SignalKind),
    threatType: hazardType.nullable(),
    action: z.enum(ThreatAction),
    infoHorizon: z.enum(InfoHorizon).optional(),
    scopeHint: z.literal('COUNTRY').optional(),
    priority: z.number().int(),
    specificity: z.number().int().min(0),
  })
  .strict()
  .superRefine((rule, ctx) => {
    if (rule.kind === SignalKind.THREAT) {
      if (rule.threatType === null) {
        ctx.addIssue({ code: 'custom', message: 'threat_requires_type' });
      }
      if (rule.infoHorizon !== undefined) {
        ctx.addIssue({ code: 'custom', message: 'threat_has_horizon' });
      }
      if (rule.action === ThreatAction.UNKNOWN) {
        ctx.addIssue({ code: 'custom', message: 'threat_requires_action' });
      }
    } else if (
      rule.action !== ThreatAction.UNKNOWN ||
      rule.infoHorizon === undefined
    ) {
      ctx.addIssue({ code: 'custom', message: 'info_shape' });
    }
  });

const sourceSchema = z
  .object({
    externalId: z.string().regex(/^[a-z0-9-]+$/),
    name: phrase,
    type: z
      .enum(SourceType)
      .refine((type) => type !== SourceType.TELEGRAM, 'telegram_not_seeded'),
    kind: z.enum(['OFFICIAL', 'COMMUNITY']),
    trustWeight: z.number().min(0).max(1),
    defaultRegionCode: z.string(),
    enabled: z.boolean(),
    signatures: z.array(phrase),
  })
  .strict();

const bindingSchema = z
  .object({
    sourceType: z.enum(SourceType),
    sourceExternalId: z.string(),
    contractCode: z.string(),
    contractVersion: z.string(),
    enabled: z.boolean(),
    priorityOverride: z.number().int().nullable().optional(),
  })
  .strict();

const contractSchema = z
  .object({
    code: z.string().regex(/^WIRE_[A-Z0-9_]+_V\d+$/),
    version: z.string(),
    parserKey: z.string(),
    parserVersion: z.string(),
    outputSchemaVersion: z.string(),
    enabled: z.boolean(),
    priority: z.number().int(),
    fullMatchRequired: z.boolean(),
    supportsMultipleClaims: z.boolean(),
    supportsReplySemantics: z.boolean(),
    description: phrase,
    config: z.record(z.string(), z.unknown()),
  })
  .strict();

function seed<T>(fileName: string, schema: z.ZodType<T>): T {
  const path = resolveSeedFile(fileName);
  if (!path) {
    throw new Error(`${fileName} is missing from ${resolveSeedDir()}`);
  }
  return schema.parse(readSeedJson(path));
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (seen.has(value)) {
      return true;
    }
    seen.add(value);
    return false;
  });
}

const regions = seed(
  'regions.geo.json',
  z.object({ features: z.array(regionFeatureSchema) }),
).features.map((feature) => feature.properties);
const regionCodes = new Set(regions.map((region) => region.code));
const aliases = seed('location-aliases.json', z.array(aliasSchema));
const rules = seed('threat-detection-rules.json', z.array(ruleSchema));
const sources = seed('sources.json', z.array(sourceSchema));
const contracts = seed(
  'message-structure-contracts.json',
  z.array(contractSchema),
);
const bindings = seed(
  'source-message-structure-contracts.json',
  z.array(bindingSchema),
);
const dictionaries = seed('dictionaries.json', languageDictionarySchema);
const threatTypes = loadThreatTypeSeeds(resolveSeedDir());

describe('seed directory', () => {
  it('resolves SEED_DIR against the backend root, defaulting to ./seeds', () => {
    expect(resolveSeedDir()).toBe(resolve(BACKEND_ROOT, 'seeds'));
    expect(resolveSeedDir('  ')).toBe(resolve(BACKEND_ROOT, 'seeds'));
    expect(resolveSeedDir('./fixtures')).toBe(
      resolve(BACKEND_ROOT, 'fixtures'),
    );
    expect(resolveSeedDir(resolve('/srv/seeds'))).toBe(resolve('/srv/seeds'));
    expect(resolveSeedFile('no-such-file.json')).toBeNull();
  });

  it('documents every seed file in seeds/README.md', () => {
    const dir = resolveSeedDir();
    const readme = readFileSync(resolve(dir, 'README.md'), 'utf8');
    const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
    expect(files.filter((name) => !readme.includes(`\`${name}\``))).toEqual([]);
  });
});

describe('threat-types.json', () => {
  it('lists every hazard type once with the parent the type hierarchy uses', () => {
    expect(threatTypes.map((seed) => seed.type).sort()).toEqual(
      [...HAZARD_TYPES].sort(),
    );
    expect(
      threatTypes
        .filter(
          (seed) => seed.parent !== (THREAT_TYPE_PARENT[seed.type] ?? null),
        )
        .map((seed) => `${seed.type} -> ${seed.parent}`),
    ).toEqual([]);
  });

  it('writes English labels and lower-case speech labels', () => {
    expect(
      threatTypes
        .filter(
          (seed) =>
            !/^[A-Z][A-Za-z ]+$/.test(seed.label) ||
            !/^[a-z ]+$/.test(seed.speechLabel),
        )
        .map((seed) => seed.type),
    ).toEqual([]);
  });

  it('gives every detection rule hazard type a catalogue entry', () => {
    const catalogued = new Set(threatTypes.map((seed) => seed.type));
    expect(
      rules
        .filter((rule) => rule.threatType && !catalogued.has(rule.threatType))
        .map((rule) => rule.id),
    ).toEqual([]);
  });
});

describe('location-aliases.json', () => {
  it('points every alias at a region from regions.geo.json', () => {
    expect(
      aliases
        .filter((alias) => !regionCodes.has(alias.regionCode))
        .map((alias) => `${alias.phrase} -> ${alias.regionCode}`),
    ).toEqual([]);
  });

  it('has one NAME alias per region carrying the region name', () => {
    const names = aliases.filter((alias) => alias.kind === 'NAME');
    expect(names).toHaveLength(regions.length);
    expect(
      regions.filter(
        (region) =>
          !names.some(
            (alias) =>
              alias.regionCode === region.code && alias.phrase === region.name,
          ),
      ),
    ).toEqual([]);
  });

  it('has no duplicate phrase for the same region', () => {
    expect(
      duplicates(
        aliases.map(
          (alias) =>
            `${alias.phrase.toLocaleLowerCase('en')}|${alias.regionCode}`,
        ),
      ),
    ).toEqual([]);
  });

  it.each([
    ['the North', 'NORTHFIELD', 'NICKNAME'],
    ['the Port', 'SOUTHPORT', 'NICKNAME'],
    ['the Lakes', 'LAKESHIRE', 'NICKNAME'],
    ['Nfld', 'NORTHFIELD', 'ABBREVIATION'],
    ['E-march', 'EASTMARCH', 'ABBREVIATION'],
    ['AC', 'ARCADIA_CITY', 'ABBREVIATION'],
    ['downtown', 'MIDTOWN', 'COLLOQUIAL'],
    ['Lakeshier', 'LAKESHIRE', 'MISSPELLING'],
  ])('maps %s to %s as %s', (aliasPhrase, regionCode, kind) => {
    expect(aliases).toContainEqual(
      expect.objectContaining({ phrase: aliasPhrase, regionCode, kind }),
    );
  });

  it('keeps the homonyms the tier logic is tested on', () => {
    const regionsNamed = (name: string) =>
      aliases
        .filter((alias) => alias.kind === 'NAME' && alias.phrase === name)
        .map((alias) => alias.regionCode)
        .sort();
    expect(regionsNamed('Riverton')).toEqual([
      'RIVERTON',
      'RIVERTON_CENTRE',
      'SOUTHDOWN_RIVERTON',
    ]);
    expect(regionsNamed('Millbrook')).toEqual([
      'CAIRNHILL_MILLBROOK',
      'GREYWATER_MILLBROOK',
      'WESTMOOR_MILLBROOK',
    ]);
  });
});

describe('threat-detection-rules.json', () => {
  it('has unique ids and unique expressions per match type', () => {
    expect(duplicates(rules.map((rule) => rule.id))).toEqual([]);
    expect(
      duplicates(
        rules.map(
          (rule) =>
            `${rule.matchType}|${rule.expression.toLocaleLowerCase('en')}`,
        ),
      ),
    ).toEqual([]);
  });

  it('passes the detection rule validation, including regex safety', () => {
    expect(
      rules
        .map((rule) => ({
          id: rule.id,
          error: validateThreatDetectionRule({
            ...rule,
            threatType: rule.threatType,
            scopeHint: null,
            source: SeedOrigin.SEED,
          }),
        }))
        .filter((item) => item.error !== null),
    ).toEqual([]);
  });

  it('ranks the specific hazard above its family root', () => {
    const specificity = (expression: string) =>
      rules.find((rule) => rule.expression === expression)?.specificity ?? -1;
    expect(specificity('flash flood')).toBeGreaterThan(specificity('flood'));
    expect(specificity('tornado')).toBeGreaterThan(specificity('storm'));
    expect(specificity('storm surge')).toBeGreaterThan(specificity('storm'));
  });

  it('covers every hazard type, all-clear phrases and info-only phrases', () => {
    const startTypes = new Set(
      rules
        .filter((rule) => rule.action === ThreatAction.START)
        .map((rule) => rule.threatType),
    );
    expect(
      HAZARD_TYPES.filter(
        (type) => type !== ThreatType.UNKNOWN && !startTypes.has(type),
      ),
    ).toEqual([]);
    const endPhrases = rules
      .filter((rule) => rule.action === ThreatAction.END)
      .map((rule) => rule.expression);
    expect(endPhrases).toEqual(
      expect.arrayContaining([
        'all clear',
        'cleared',
        '(?<!alerts? )lifted',
        'contained',
        'no longer a threat',
      ]),
    );
    const infoPhrases = rules
      .filter((rule) => rule.kind === SignalKind.INFO)
      .map((rule) => rule.expression);
    expect(infoPhrases).toEqual(
      expect.arrayContaining([
        'weather service issued an advisory',
        'river gauges rising',
        'monitoring crews deployed',
      ]),
    );
  });
});

describe('sources.json', () => {
  it('seeds the four Arcadia sources with existing default regions', () => {
    expect(
      sources.map((source) => [
        source.externalId,
        source.kind,
        source.trustWeight,
        source.defaultRegionCode,
      ]),
    ).toEqual([
      ['arcadia-emergency-wire', 'OFFICIAL', 0.95, 'ARCADIA'],
      ['northfield-watch', 'COMMUNITY', 0.6, 'NORTHFIELD'],
      ['lakeshire-spotters', 'COMMUNITY', 0.55, 'LAKESHIRE'],
      ['harbour-neighbours', 'COMMUNITY', 0.4, 'LAKESHIRE_HARBOUR'],
    ]);
    expect(
      sources.filter((source) => !regionCodes.has(source.defaultRegionCode)),
    ).toEqual([]);
  });
});

describe('message structure contracts', () => {
  it('uses registered parsers with valid configs and hazard types', () => {
    for (const contract of contracts) {
      const parser = getStructureParser(contract.parserKey);
      expect(parser?.version).toBe(contract.parserVersion);
      expect(parser?.supportedOutputSchemaVersions).toContain(
        contract.outputSchemaVersion,
      );
      const mappings = [
        ...asMappings(contract.config.threatPhrases),
        ...asMappings(contract.config.actionPhrases),
      ];
      for (const mapping of mappings) {
        expect(hazardType.safeParse(mapping.threatType).success).toBe(true);
      }
      expect(
        validateParserConfig(contract.parserKey, contract.config),
      ).toMatchObject({ ok: true });
    }
  });

  it('binds only known contracts to seeded sources of the same type', () => {
    const contractKeys = new Set(
      contracts.map((contract) => `${contract.code}@${contract.version}`),
    );
    expect(
      duplicates([...contracts.map((c) => `${c.code}@${c.version}`)]),
    ).toEqual([]);
    for (const binding of bindings) {
      expect(contractKeys).toContain(
        `${binding.contractCode}@${binding.contractVersion}`,
      );
      const source = sources.find(
        (item) => item.externalId === binding.sourceExternalId,
      );
      expect(source?.type).toBe(binding.sourceType);
      expect(source?.kind).toBe('OFFICIAL');
    }
    expect(bindings.map((binding) => binding.contractCode).sort()).toEqual(
      [...contracts.map((contract) => contract.code)].sort(),
    );
  });

  it('writes relay status phrases in normalized (lower) case', () => {
    const relay = contracts.find(
      (contract) => contract.parserKey === 'official_alert_relay',
    );
    const statusPhrases = z
      .array(lowerPhrase)
      .parse(relay?.config.statusPhrases);
    expect(statusPhrases.length).toBeGreaterThan(0);
  });
});

describe('official-alerts.demo.json', () => {
  it('only names existing region codes', () => {
    const path = resolveSeedFile('official-alerts.demo.json');
    const timeline = parseDemoOfficialAlertTimeline(readSeedJson(path!));
    expect(
      timeline.events.filter((event) => !regionCodes.has(event.regionCode)),
    ).toEqual([]);
  });
});

describe('dictionaries.json', () => {
  it('covers every compass direction once and has no duplicate phrases', () => {
    expect(
      dictionaries.compassDirections.map((entry) => entry.direction).sort(),
    ).toEqual(Object.values(MovementDirection).sort());
    const lists = [
      ...Object.values(dictionaries.locationRoles),
      dictionaries.compassDirections.flatMap((entry) => entry.phrases),
      dictionaries.motionVerbs,
      dictionaries.coursePhrases,
      dictionaries.directionConnectors,
      dictionaries.replyReferencePhrases,
      dictionaries.instructionPhrases,
      [
        ...dictionaries.segmentSplitters.strong,
        ...dictionaries.segmentSplitters.soft,
      ],
    ];
    for (const list of lists) {
      expect(duplicates(list)).toEqual([]);
    }
  });

  it('maps the instruction phrases used by the wire contracts', () => {
    const header = contracts.find(
      (contract) => contract.code === 'WIRE_HEADER_LIST_V1',
    );
    expect(dictionaries.instructionPhrases).toEqual(
      expect.arrayContaining(
        z.array(z.string()).parse(header?.config.shelterPhrases),
      ),
    );
  });
});

describe('rag/labeled-messages.jsonl', () => {
  const text = labeledMessagesSeedText();
  const { rows, problems } = parseLabeledMessages(text);
  const claims = rows.flatMap((row) => row.label.claims);

  it('parses, names seeded sources and region codes, and replies after their parent', () => {
    expect(problems).toEqual([]);
    const sourceIds = new Set(sources.map((source) => source.externalId));
    expect(rows.filter((row) => !sourceIds.has(row.sourceExternalId))).toEqual(
      [],
    );
    expect(claims.filter((claim) => !regionCodes.has(claim.region))).toEqual(
      [],
    );
    const seen = new Set<string>();
    for (const row of rows) {
      if (row.replyTo) {
        expect(seen.has(row.replyTo)).toBe(true);
      }
      seen.add(row.id);
    }
  });

  it('holds out whole clusters by the computed split, about a fifth of the rows', () => {
    expect(corpusSplitProblems(rows)).toEqual([]);
    const golden = rows.filter((row) => row.split === 'GOLDEN_HOLDOUT');
    const ratio = golden.length / rows.length;
    expect(ratio).toBeGreaterThanOrEqual(0.15);
    expect(ratio).toBeLessThanOrEqual(0.3);
    const sides = new Map<string, Set<string>>();
    for (const row of rows) {
      sides.set(
        row.cluster,
        (sides.get(row.cluster) ?? new Set()).add(row.split),
      );
    }
    expect([...sides.values()].filter((split) => split.size > 1)).toEqual([]);
  });

  it('covers every action, both kinds, every location source, horizons and relays', () => {
    const values = (pick: (claim: (typeof claims)[number]) => unknown) =>
      new Set(claims.map(pick));
    expect(values((claim) => claim.action)).toEqual(
      new Set(['START', 'UPDATE', 'END']),
    );
    expect(values((claim) => claim.kind)).toEqual(new Set(['THREAT', 'INFO']));
    expect(values((claim) => claim.locationSource)).toEqual(
      new Set(['CURRENT', 'REPLY', 'DEFAULT']),
    );
    expect(values((claim) => claim.infoHorizon)).toEqual(
      new Set([null, 'SHORT_LIVED', 'LONG_LIVED']),
    );
    expect(values((claim) => claim.contextRelation)).toEqual(
      new Set(['NONE', 'ADDITIONAL_THREAT', 'CONTINUATION', 'REROUTE']),
    );
    const relays = rows.filter(
      (row) =>
        row.label.messageClass === MessageClass.SERVICE &&
        /^Official alert:/.test(row.text),
    );
    expect(relays.length).toBeGreaterThanOrEqual(3);
  });

  it('holds out the whole nickname family with the texts golden-families.ts measures', () => {
    const family = rows.filter((row) => row.family !== undefined);
    expect(family.map((row) => [row.familyRole, row.text, row.split])).toEqual(
      NICKNAME_GOLDEN_FAMILY.map((item) => [
        item.familyRole,
        item.text,
        'GOLDEN_HOLDOUT',
      ]),
    );
  });

  it('has labels that pass the label validation against the real extraction', async () => {
    Logger.overrideLogger(false);
    try {
      const plan = await planCorpus(text, seededCorpusPlanContext());
      expect(plan.problems).toEqual([]);
      expect(plan.rows).toHaveLength(rows.length);
      const roles = new Set(
        plan.rows.flatMap((row) =>
          z
            .object({
              locationMentions: z.array(
                z.object({ role: z.string().nullable() }),
              ),
            })
            .parse(row.run.extractionSnapshot)
            .locationMentions.map((mention) => mention.role),
        ),
      );
      expect([...roles]).toEqual(
        expect.arrayContaining(['TARGET', 'VIA', 'ORIGIN']),
      );
    } finally {
      Logger.overrideLogger(['error', 'warn']);
    }
  });

  it('is documented in seeds/README.md and seeds/rag/README.md', () => {
    const dir = resolveSeedDir();
    expect(readFileSync(resolve(dir, 'README.md'), 'utf8')).toContain(
      '`rag/labeled-messages.jsonl`',
    );
    expect(readFileSync(resolve(dir, 'rag', 'README.md'), 'utf8')).toContain(
      '`labeled-messages.jsonl`',
    );
  });
});

interface SeedPhraseMapping {
  threatType: unknown;
}

function asMappings(value: unknown): SeedPhraseMapping[] {
  return (
    z
      .array(z.object({ threatType: z.unknown() }).passthrough())
      .optional()
      .parse(value) ?? []
  );
}
