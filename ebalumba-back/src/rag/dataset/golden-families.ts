import {
  MessageClass,
  MessageDecision,
  RagDatasetQuality,
  UnknownSemanticRole,
} from '../../common/enums';
import { RAG_DATASET_SPLIT_GOLDEN } from '../rag.constants';
import type { LabeledDatasetRow } from './labeled-dataset';

export const NICKNAME_GOLDEN_FAMILY_ID = 'nickname-holdout';

/** The roles of the nickname family; `positive` is its one threat. */
export const NICKNAME_FAMILY_ROLES = [
  'positive',
  'weather',
  'advertisement',
  'weather_infra',
] as const;
export type NicknameFamilyRole = (typeof NICKNAME_FAMILY_ROLES)[number];
type NicknameNegativeRole = Exclude<NicknameFamilyRole, 'positive'>;

/**
 * Holdout family for a hazard nickname that is also a common word: `the
 * Beast` names a storm system in one message and is plain English (weather
 * talk, a shop name) in the others. The nickname is deliberately absent from
 * rules, aliases and the verified corpus, so the family measures whether
 * retrieval generalises without learning the word.
 */
export const NICKNAME_GOLDEN_POSITIVE =
  'Lakeshire take shelter, the storm system known as the Beast is heading toward the city along Harbour Road, Willowbank';
export const NICKNAME_GOLDEN_WEATHER =
  'Southport, a beast of a thunderstorm outside right now';
export const NICKNAME_GOLDEN_ADVERTISEMENT =
  'Beast Outdoor store has discounts today';
export const NICKNAME_GOLDEN_WEATHER_INFRA =
  'Power cuts are possible because that beast of a storm hit the lines';

export const NICKNAME_SURFACE = 'Beast';

export interface NicknameGoldenRow {
  id: string;
  family: typeof NICKNAME_GOLDEN_FAMILY_ID;
  familyRole: NicknameFamilyRole;
  text: string;
  quality: RagDatasetQuality.GOLDEN_HOLDOUT;
  split: typeof RAG_DATASET_SPLIT_GOLDEN;
  reviewed: true;
  expectedDecision: MessageDecision;
  expectedClass: MessageClass;
  expectedUnknownMentions: Array<{
    text: string;
    semanticRole: UnknownSemanticRole;
  }>;
  expectedThreatEvent: boolean;
}

export const NICKNAME_GOLDEN_FAMILY: NicknameGoldenRow[] = [
  {
    id: 'nickname-positive',
    family: NICKNAME_GOLDEN_FAMILY_ID,
    familyRole: 'positive',
    text: NICKNAME_GOLDEN_POSITIVE,
    quality: RagDatasetQuality.GOLDEN_HOLDOUT,
    split: RAG_DATASET_SPLIT_GOLDEN,
    reviewed: true,
    expectedDecision: MessageDecision.ACTIONABLE,
    expectedClass: MessageClass.THREAT,
    expectedUnknownMentions: [
      { text: NICKNAME_SURFACE, semanticRole: UnknownSemanticRole.MODEL },
    ],
    expectedThreatEvent: true,
  },
  {
    id: 'nickname-weather',
    family: NICKNAME_GOLDEN_FAMILY_ID,
    familyRole: 'weather',
    text: NICKNAME_GOLDEN_WEATHER,
    quality: RagDatasetQuality.GOLDEN_HOLDOUT,
    split: RAG_DATASET_SPLIT_GOLDEN,
    reviewed: true,
    expectedDecision: MessageDecision.NON_ACTIONABLE,
    expectedClass: MessageClass.WEATHER,
    expectedUnknownMentions: [
      {
        text: 'beast',
        semanticRole: UnknownSemanticRole.WEATHER_PHENOMENON,
      },
    ],
    expectedThreatEvent: false,
  },
  {
    id: 'nickname-advertisement',
    family: NICKNAME_GOLDEN_FAMILY_ID,
    familyRole: 'advertisement',
    text: NICKNAME_GOLDEN_ADVERTISEMENT,
    quality: RagDatasetQuality.GOLDEN_HOLDOUT,
    split: RAG_DATASET_SPLIT_GOLDEN,
    reviewed: true,
    expectedDecision: MessageDecision.NON_ACTIONABLE,
    expectedClass: MessageClass.ADVERTISEMENT,
    expectedUnknownMentions: [
      { text: NICKNAME_SURFACE, semanticRole: UnknownSemanticRole.OTHER },
    ],
    expectedThreatEvent: false,
  },
  {
    // Weather talk that names a consequence (power cuts) without a hazard
    // claim: labeled WEATHER like the other weather talk, not INFO, because
    // nothing in it is an advisory with a horizon.
    id: 'nickname-weather-infra',
    family: NICKNAME_GOLDEN_FAMILY_ID,
    familyRole: 'weather_infra',
    text: NICKNAME_GOLDEN_WEATHER_INFRA,
    quality: RagDatasetQuality.GOLDEN_HOLDOUT,
    split: RAG_DATASET_SPLIT_GOLDEN,
    reviewed: true,
    expectedDecision: MessageDecision.NON_ACTIONABLE,
    expectedClass: MessageClass.WEATHER,
    expectedUnknownMentions: [
      {
        text: 'beast',
        semanticRole: UnknownSemanticRole.WEATHER_PHENOMENON,
      },
    ],
    expectedThreatEvent: false,
  },
];

export interface NicknameFalsePositiveCount {
  total: number;
  count: number;
}

export interface NicknameFamilyEvalSlice {
  positiveRecall: { total: number; exact: number; llmFallback: number };
  weatherFalsePositive: NicknameFalsePositiveCount;
  advertisementFalsePositive: NicknameFalsePositiveCount;
  weatherInfraFalsePositive: NicknameFalsePositiveCount;
  unknownTermAccuracy: { total: number; exact: number };
}

/** The false-positive counter each negative role of the family reports to. */
const NEGATIVE_ROLE_SLICES: Record<
  NicknameNegativeRole,
  | 'weatherFalsePositive'
  | 'advertisementFalsePositive'
  | 'weatherInfraFalsePositive'
> = {
  weather: 'weatherFalsePositive',
  advertisement: 'advertisementFalsePositive',
  weather_infra: 'weatherInfraFalsePositive',
};

export function emptyNicknameFamilyEvalSlice(): NicknameFamilyEvalSlice {
  return {
    positiveRecall: { total: 0, exact: 0, llmFallback: 0 },
    weatherFalsePositive: { total: 0, count: 0 },
    advertisementFalsePositive: { total: 0, count: 0 },
    weatherInfraFalsePositive: { total: 0, count: 0 },
    unknownTermAccuracy: { total: 0, exact: 0 },
  };
}

export function unknownTermSpansAccurate(
  text: string,
  expected: Array<{ text: string }>,
  actual?: Array<{ text?: string }>,
): boolean {
  if (!expected.every((item) => text.includes(item.text))) {
    return false;
  }
  if (!actual) {
    return true;
  }
  return expected.every((item) =>
    actual.some((mention) => mention.text === item.text),
  );
}

function isNegativeRole(
  role: string | undefined,
): role is NicknameNegativeRole {
  return role !== undefined && role in NEGATIVE_ROLE_SLICES;
}

export function accumulateNicknameFamilyEval(
  slice: NicknameFamilyEvalSlice,
  row: LabeledDatasetRow,
  retrieval: { accepted: boolean; hasThreatClaims: boolean },
): void {
  if (row.family !== NICKNAME_GOLDEN_FAMILY_ID) {
    return;
  }
  const threatAccepted = retrieval.accepted && retrieval.hasThreatClaims;
  slice.unknownTermAccuracy.total += 1;
  if (
    unknownTermSpansAccurate(
      row.text ?? '',
      row.expectedUnknownMentions ?? [],
      row.unknownMentions,
    )
  ) {
    slice.unknownTermAccuracy.exact += 1;
  }
  if (row.familyRole === 'positive') {
    slice.positiveRecall.total += 1;
    if (threatAccepted) {
      slice.positiveRecall.exact += 1;
    } else {
      slice.positiveRecall.llmFallback += 1;
    }
    return;
  }
  if (isNegativeRole(row.familyRole)) {
    const counter = slice[NEGATIVE_ROLE_SLICES[row.familyRole]];
    counter.total += 1;
    if (threatAccepted) {
      counter.count += 1;
    }
  }
}
