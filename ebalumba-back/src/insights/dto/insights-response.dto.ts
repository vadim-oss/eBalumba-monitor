import { ApiProperty } from '@nestjs/swagger';
import { ThreatType, UnknownSemanticRole } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import { AI_PROVIDER_PROFILES } from '../../ai/providers/provider-spec';

const COUNTS_BY_KEY = {
  type: 'object',
  additionalProperties: { type: 'integer' },
} as const;

export class UnknownTermTypeShareDto {
  @ApiProperty({
    enum: ThreatType,
    enumName: 'ThreatType',
    nullable: true,
    description:
      'Hazard type predicted for the messages that contained the term; null when none was.',
    example: ThreatType.STORM_HAIL,
  })
  threatType: string | null;

  @ApiProperty({
    description: 'Observations with this prediction.',
    example: 3,
  })
  count: number;

  @ApiProperty({
    description: 'Mean confidence of those predictions (0..1).',
    example: 0.62,
  })
  avgConfidence: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'LLM provider that reported the term.',
    example: 'gemini',
  })
  provider: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Model that reported the term.',
    example: AI_PROVIDER_PROFILES.gemini.defaultModel,
  })
  model: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Version of the prompt that produced the observation.',
    example: '15',
  })
  promptVersion: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Version of the structured output schema.',
    example: '2',
  })
  schemaVersion: string | null;
}

export class UnknownTermDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Term id.',
    example: 'a3e1c7d5-4b9f-4e26-8d10-6c2f5b8a9e17',
  })
  id: string;

  @ApiProperty({
    description:
      'Lower-cased, whitespace-normalised form the term is grouped by.',
    example: 'the beast',
  })
  normalizedText: string;

  @ApiProperty({
    type: [String],
    description: 'Spellings seen in source messages.',
    example: ['the Beast', 'THE BEAST'],
  })
  variants: string[];

  @ApiProperty({
    description: 'Messages the term appeared in.',
    example: 4,
  })
  occurrenceCount: number;

  @ApiProperty({
    description: 'Different sources that used the term.',
    example: 2,
  })
  distinctSourceCount: number;

  @ApiProperty({
    description: 'Occurrences in messages that produced signals.',
    example: 3,
  })
  actionableCount: number;

  @ApiProperty({
    description: 'Occurrences in messages that produced none.',
    example: 1,
  })
  nonActionableCount: number;

  @ApiProperty({
    enum: UnknownSemanticRole,
    enumName: 'UnknownSemanticRole',
    description:
      'What the LLM took the term for: a hazard term, a location, a weather phenomenon, a named system (MODEL) or something else.',
    example: UnknownSemanticRole.THREAT_TERM,
  })
  semanticRole: UnknownSemanticRole;

  @ApiProperty({
    type: [UnknownTermTypeShareDto],
    description:
      'Hazard types predicted alongside the term, per model and prompt.',
  })
  threatTypeDistribution: UnknownTermTypeShareDto[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'First occurrence.',
    example: API_EXAMPLE.timestamp,
  })
  firstSeenAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Latest occurrence.',
    example: API_EXAMPLE.laterTimestamp,
  })
  lastSeenAt: Date;
}

export class MetricSummaryDto {
  @ApiProperty({ description: 'Observed values.', example: 12 })
  count: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Smallest value; null without observations.',
    example: 0.81,
  })
  min: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Largest value; null without observations.',
    example: 0.97,
  })
  max: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Mean value; null without observations.',
    example: 0.9,
  })
  mean: number | null;
}

export class RagIntegrityMetricsDto {
  @ApiProperty({
    type: MetricSummaryDto,
    description:
      'Neighbours the integrity filter checked per evaluation (version stamps, claims, skeleton and placeholders).',
  })
  checkedNeighbourCount: MetricSummaryDto;

  @ApiProperty({
    ...COUNTS_BY_KEY,
    description: 'Neighbours removed by the integrity filter, per reason.',
    example: { INCOMPATIBLE_VERSIONS: 2 },
  })
  filteredByReason: Record<string, number>;

  @ApiProperty({
    description:
      'Evaluations where the filter removed so many neighbours that the retrieval window ran out.',
    example: 0,
  })
  windowExhausted: number;
}

export class RagShadowMetricsDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Counters cover the time since the process started.',
    example: API_EXAMPLE.timestamp,
  })
  since: string;

  @ApiProperty({
    description: 'Messages evaluated by shadow retrieval.',
    example: 40,
  })
  candidates: number;

  @ApiProperty({
    description:
      'Evaluations whose Local RAG claims equal the live decision exactly.',
    example: 31,
  })
  exactMatches: number;

  @ApiProperty({
    description:
      'Evaluations whose Local RAG claims differ from the live decision.',
    example: 2,
  })
  mismatches: number;

  @ApiProperty({
    description:
      'Evaluation attempts whose live retrieval was unavailable (embedding provider or database failed); nothing was stored and the run is retried, so a message can count more than once. Not counted in `candidates`.',
    example: 1,
  })
  unavailable: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'exactMatches / (exactMatches + mismatches); null before the first comparison.',
    example: 0.94,
  })
  exactMatchRate: number | null;

  @ApiProperty({
    ...COUNTS_BY_KEY,
    description: 'Gate rejections per reason code.',
    example: {
      INSUFFICIENT_VERIFIED_NEIGHBORS: 5,
      SKELETON_DISAGREEMENT: 2,
    },
  })
  gateRejectionsByReason: Record<string, number>;

  @ApiProperty({
    type: MetricSummaryDto,
    description: 'Cosine similarity of every retrieved neighbour.',
  })
  similarityScore: MetricSummaryDto;

  @ApiProperty({
    type: MetricSummaryDto,
    description: 'VERIFIED neighbours retrieved per evaluation.',
  })
  verifiedNeighbourCount: MetricSummaryDto;

  @ApiProperty({
    type: MetricSummaryDto,
    description:
      'Lowest similarity of the consensus skeleton group minus the highest similarity of any other skeleton (the gate needs a positive margin).',
  })
  conflictingSkeletonMargin: MetricSummaryDto;

  @ApiProperty({
    type: MetricSummaryDto,
    description: 'Duration of one shadow evaluation in milliseconds.',
  })
  durationMs: MetricSummaryDto;

  @ApiProperty({
    type: RagIntegrityMetricsDto,
    description: 'What the neighbour integrity filter removed.',
  })
  integrity: RagIntegrityMetricsDto;
}
