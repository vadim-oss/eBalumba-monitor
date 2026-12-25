import { resolve } from 'node:path';
import { z } from 'zod';
import { MovementDirection, RegionType } from '../../common/enums';
import { readSeedJson, resolveSeedDir } from '../../database/seed/seed-files';
import { SeedValidationError } from '../../database/seed/seed-validation.error';

export const LANGUAGE_DICTIONARY_SEED_FILE = 'dictionaries.json';

const phrase = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), 'untrimmed')
  .refine((value) => value === value.toLocaleLowerCase('en'), 'not_lower_case');

const phraseList = z.array(phrase).min(1);

export const languageDictionarySchema = z
  .object({
    locationRoles: z
      .object({
        target: phraseList,
        bareTarget: phraseList,
        origin: phraseList,
        via: phraseList,
        crossing: phraseList,
      })
      .strict(),
    motionVerbs: phraseList,
    coursePhrases: phraseList,
    directionConnectors: phraseList,
    compassDirections: z
      .array(
        z
          .object({
            direction: z.nativeEnum(MovementDirection),
            phrases: phraseList,
          })
          .strict(),
      )
      .length(8),
    replyReferencePhrases: phraseList,
    instructionPhrases: phraseList,
    segmentSplitters: z
      .object({ strong: phraseList, soft: phraseList })
      .strict(),
    infoWindows: z
      .object({
        durationPrefixes: phraseList,
        durationUnits: z
          .array(
            z
              .object({
                minutes: z.number().int().positive(),
                singular: phraseList,
                plural: phraseList,
              })
              .strict(),
          )
          .min(1),
        untilWords: phraseList,
        namedPeriods: z.array(
          z
            .object({
              phrase,
              until: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
              dayOffset: z.number().int().min(0).max(1).default(0),
            })
            .strict(),
        ),
        maxMinutes: z.number().int().positive(),
      })
      .strict(),
    adminUnitWords: z
      .array(
        z
          .object({ word: phrase, regionType: z.nativeEnum(RegionType) })
          .strict(),
      )
      .min(1),
  })
  .strict();

/**
 * The word lists that drive the language-dependent parts of text processing
 * (route roles, movement direction, reply references, instructions, clause
 * splitting, informational time windows, administrative unit words). Every
 * entry is a lower-case phrase matched on normalized text as written: there
 * is no inflection logic, so a new language or wording is a data change in
 * `dictionaries.json`.
 */
export type LanguageDictionary = z.infer<typeof languageDictionarySchema>;

export function parseLanguageDictionary(raw: unknown): LanguageDictionary {
  const parsed = languageDictionarySchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SeedValidationError(
      `${LANGUAGE_DICTIONARY_SEED_FILE} is invalid at ${issue.path.join('.')}: ${issue.message}`,
    );
  }
  return parsed.data;
}

export function loadLanguageDictionary(seedDir: string): LanguageDictionary {
  return parseLanguageDictionary(
    readSeedJson(resolve(seedDir, LANGUAGE_DICTIONARY_SEED_FILE)),
  );
}

let active: LanguageDictionary | null = null;

/**
 * The dictionary text processing uses. The pure processing functions read it
 * synchronously, so it is held process-wide: startup installs the one from
 * `SEED_DIR`, and until then (unit tests, CLIs) the default seed directory is
 * read on first use.
 */
export function languageDictionary(): LanguageDictionary {
  active ??= loadLanguageDictionary(resolveSeedDir());
  return active;
}

export function installLanguageDictionary(
  dictionary: LanguageDictionary,
): void {
  active = dictionary;
}

/**
 * Source of a regular expression matching `phrase` literally, with any run
 * of whitespace where the phrase has a space and optional whitespace before
 * trailing punctuation (`update:` also matches `update :`).
 */
export function phrasePatternSource(value: string): string {
  return value
    .split(' ')
    .map(escapeRegExp)
    .join('\\s+')
    .replace(/([\p{L}\p{N}])(\\?[^\p{L}\p{N}\s\\])$/u, '$1\\s*$2');
}

/** Alternation of the phrases, longest first so a longer phrase wins. */
export function phraseAlternationSource(values: readonly string[]): string {
  return [...values]
    .sort((left, right) => right.length - left.length)
    .map(phrasePatternSource)
    .join('|');
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}
