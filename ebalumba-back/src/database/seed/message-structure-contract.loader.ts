import { createHash } from 'crypto';
import { z } from 'zod';
import { SourceType } from '../../common/enums';
import { stableSerialize } from '../../common/logging/stable-serialize';
import { normalizeTelegramChannelExternalId } from '../../source/adapters/telegram-message.mapper';
import { readSeedJson, resolveSeedFile } from './seed-files';
import { getStructureParser } from '../../processing/contracts/parser-registry';
import { validateParserConfig } from '../../processing/contracts/parser-config.schema';

export const MESSAGE_STRUCTURE_CONTRACTS_FILE =
  'message-structure-contracts.json';
export const SOURCE_MESSAGE_STRUCTURE_CONTRACTS_FILE =
  'source-message-structure-contracts.json';

export class MessageStructureContractSeedError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MessageStructureContractSeedError';
  }
}

export interface MessageStructureContractSeed {
  code: string;
  version: string;
  parserKey: string;
  parserVersion: string;
  outputSchemaVersion: string;
  enabled: boolean;
  priority: number;
  fullMatchRequired: boolean;
  supportsMultipleClaims: boolean;
  supportsReplySemantics: boolean;
  description: string;
  config: unknown;
  configHash: string;
  definitionHash: string;
}

export interface SourceMessageStructureContractSeed {
  sourceType: SourceType;
  sourceExternalId: string;
  contractCode: string;
  contractVersion: string;
  enabled: boolean;
  priorityOverride?: number | null;
}

const nonEmpty = z.string().trim().min(1);

/** One entry of `message-structure-contracts.json`; `config` is checked by its parser. */
const definitionSchema = z
  .object({
    code: nonEmpty,
    version: nonEmpty,
    parserKey: nonEmpty,
    parserVersion: nonEmpty.default('1'),
    outputSchemaVersion: nonEmpty.default('1'),
    enabled: z.boolean().default(true),
    priority: z.number().int().default(0),
    fullMatchRequired: z.boolean().default(true),
    supportsMultipleClaims: z.boolean().default(false),
    supportsReplySemantics: z.boolean().default(false),
    description: z.string().trim().default(''),
    config: z.unknown(),
  })
  .strict();

/** One entry of `source-message-structure-contracts.json`. */
const bindingSchema = z
  .object({
    sourceType: z.enum(SourceType),
    sourceExternalId: nonEmpty,
    contractCode: nonEmpty,
    contractVersion: nonEmpty,
    enabled: z.boolean().default(true),
    priorityOverride: z.number().int().nullable().default(null),
  })
  .strict();

export function loadMessageStructureContractSeeds(
  customDir?: string,
): MessageStructureContractSeed[] {
  const filePath = resolveSeedFile(MESSAGE_STRUCTURE_CONTRACTS_FILE, customDir);
  if (!filePath) {
    return [];
  }
  return parseContractDefinitions(readSeedJson(filePath));
}

export function loadSourceMessageStructureContractSeeds(
  customDir?: string,
): SourceMessageStructureContractSeed[] {
  const filePath = resolveSeedFile(
    SOURCE_MESSAGE_STRUCTURE_CONTRACTS_FILE,
    customDir,
  );
  if (!filePath) {
    return [];
  }
  return parseContractBindings(readSeedJson(filePath));
}

export function parseContractDefinitions(
  raw: unknown,
): MessageStructureContractSeed[] {
  const parsed = z.array(definitionSchema).safeParse(raw);
  if (!parsed.success) {
    throw invalidSeed(
      'invalid_definition',
      MESSAGE_STRUCTURE_CONTRACTS_FILE,
      parsed.error,
    );
  }
  return parsed.data.map(toDefinition);
}

export function parseContractBindings(
  raw: unknown,
): SourceMessageStructureContractSeed[] {
  const parsed = z.array(bindingSchema).safeParse(raw);
  if (!parsed.success) {
    throw invalidSeed(
      'invalid_binding',
      SOURCE_MESSAGE_STRUCTURE_CONTRACTS_FILE,
      parsed.error,
    );
  }
  return parsed.data.map((binding) => ({
    ...binding,
    sourceExternalId: normalizeSourceExternalId(
      binding.sourceType,
      binding.sourceExternalId,
    ),
  }));
}

function invalidSeed(
  code: string,
  file: string,
  error: z.ZodError,
): MessageStructureContractSeedError {
  const issue = error.issues[0];
  return new MessageStructureContractSeedError(
    code,
    `${file} is invalid at ${issue.path.join('.')}: ${issue.message}`,
  );
}

export function hashJson(value: unknown): string {
  return createHash('sha256').update(stableSerialize(value)).digest('hex');
}

export function definitionHashOf(seed: {
  code: string;
  version: string;
  parserKey: string;
  parserVersion: string;
  outputSchemaVersion: string;
  fullMatchRequired: boolean;
  supportsMultipleClaims: boolean;
  supportsReplySemantics: boolean;
  config: unknown;
}): string {
  return hashJson({
    code: seed.code,
    version: seed.version,
    parserKey: seed.parserKey,
    parserVersion: seed.parserVersion,
    outputSchemaVersion: seed.outputSchemaVersion,
    fullMatchRequired: seed.fullMatchRequired,
    supportsMultipleClaims: seed.supportsMultipleClaims,
    supportsReplySemantics: seed.supportsReplySemantics,
    config: seed.config,
  });
}

/**
 * Checks a schema-valid definition against its parser (known key, matching
 * parser version, supported output schema, valid config) and adds the hashes.
 */
function toDefinition(
  raw: z.infer<typeof definitionSchema>,
): MessageStructureContractSeed {
  const { code, version, parserKey, parserVersion, outputSchemaVersion } = raw;
  const engine = getStructureParser(parserKey);
  if (!engine) {
    throw new MessageStructureContractSeedError(
      'unknown_parser',
      `unknown parserKey ${parserKey}`,
    );
  }
  if (parserVersion !== engine.version) {
    throw new MessageStructureContractSeedError(
      'unsupported_parser_version',
      `${code}@${version} parserVersion ${parserVersion} is not ${engine.version}`,
    );
  }
  if (!engine.supportedOutputSchemaVersions.includes(outputSchemaVersion)) {
    throw new MessageStructureContractSeedError(
      'unsupported_schema_version',
      `${code}@${version} outputSchemaVersion ${outputSchemaVersion} is unsupported`,
    );
  }
  const validated = validateParserConfig(parserKey, raw.config);
  if (!validated.ok) {
    throw new MessageStructureContractSeedError(
      validated.reason,
      `${code}@${version} has invalid config`,
    );
  }
  const seed = { ...raw, config: validated.config };
  return {
    ...seed,
    configHash: hashJson(seed.config),
    definitionHash: definitionHashOf(seed),
  };
}

/** Telegram channel ids are compared in their canonical form; other ids as written. */
export function normalizeSourceExternalId(
  sourceType: SourceType,
  externalId: string,
): string {
  return sourceType === SourceType.TELEGRAM
    ? normalizeTelegramChannelExternalId(externalId)
    : externalId.trim();
}
