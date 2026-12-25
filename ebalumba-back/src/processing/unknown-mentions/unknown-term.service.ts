import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import {
  MessageClass,
  MessageDecision,
  ThreatType,
  UnknownSemanticRole,
} from '../../common/enums';
import { serializeError } from '../../common/logging/error-serialize';
import { CLAIM_LINKING_PROMPT_VERSION } from '../../ai/prompts/claim-linking.prompt';
import { CLAIM_LINKING_SCHEMA_VERSION } from '../../ai/schemas/claim-linking.schema';
import { ProcessingState } from '../state/processing-state';
import { UnknownTermObservation } from './unknown-term-observation.entity';
import {
  UnknownTermCandidate,
  type UnknownTermTypeDistributionEntry,
} from './unknown-term-candidate.entity';
import type { UnknownMention } from './unknown-mention';

const INSERT_OBSERVATION_SQL = `
INSERT INTO unknown_term_observations (
  message_understanding_run_id,
  raw_message_id,
  source_id,
  surface_text,
  normalized_text,
  start,
  "end",
  semantic_role,
  predicted_threat_type,
  prediction_confidence,
  message_class,
  evidence,
  event_created
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
ON CONFLICT (
  message_understanding_run_id,
  start,
  "end",
  normalized_text
)
DO NOTHING
RETURNING id
`;

/**
 * Marks the observations of the message's other runs as superseded and
 * returns the terms they counted for, so their candidates are recounted.
 */
const SUPERSEDE_OTHER_RUNS_SQL = `
WITH superseded AS (
  UPDATE unknown_term_observations
  SET superseded_at = CURRENT_TIMESTAMP
  WHERE raw_message_id = $1
    AND message_understanding_run_id <> $2
    AND superseded_at IS NULL
  RETURNING normalized_text
)
SELECT DISTINCT normalized_text AS "normalizedText" FROM superseded
`;

/**
 * Creates the candidate of a term or adds the surface variant to it in one
 * statement, so concurrent messages naming the same new term never race on
 * the unique `normalized_text`. Counters are recomputed afterwards from the
 * observations.
 */
const UPSERT_CANDIDATE_SQL = `
INSERT INTO unknown_term_candidates AS candidate (
  normalized_text,
  variants,
  semantic_role,
  first_seen_at,
  last_seen_at
)
VALUES ($1, jsonb_build_array($2::text), $3, now(), now())
ON CONFLICT (normalized_text) DO UPDATE SET
  variants = CASE
    WHEN candidate.variants @> jsonb_build_array($2::text)
      THEN candidate.variants
    ELSE candidate.variants || jsonb_build_array($2::text)
  END,
  semantic_role = EXCLUDED.semantic_role,
  last_seen_at = EXCLUDED.last_seen_at,
  updated_at = now()
`;

/** Upper bound on the candidates one listing returns. */
const CANDIDATE_LIST_LIMIT = 200;

@Injectable()
export class UnknownTermService {
  private readonly logger = new Logger(UnknownTermService.name);

  constructor(
    @InjectRepository(UnknownTermCandidate)
    private readonly candidates: Repository<UnknownTermCandidate>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Records the run's unknown mentions as observations and recounts every
   * candidate they or the superseded observations of the message's earlier
   * runs counted for. A run without unknown mentions still supersedes the
   * earlier observations. Failures are logged and never thrown.
   */
  async recordFromState(state: ProcessingState): Promise<void> {
    const runId = state.message.runId;
    if (!runId) {
      return;
    }
    try {
      await this.dataSource.transaction(async (manager) => {
        const touched = new Set(
          await this.supersedeOtherRunObservations(manager, state, runId),
        );
        for (const mention of state.extraction.unknownMentions) {
          const inserted = await this.insertObservation(
            manager,
            mention,
            state,
            runId,
          );
          if (!inserted) {
            continue;
          }
          await manager.query(UPSERT_CANDIDATE_SQL, [
            mention.normalizedText,
            mention.text,
            mention.semanticRole,
          ]);
          touched.add(mention.normalizedText);
        }
        for (const normalizedText of touched) {
          await this.refreshCandidateAggregates(manager, normalizedText);
        }
      });
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'unknown_term_record_failed',
          rawMessageId: state.message.raw.id,
          understandingRunId: runId,
          error: serializeError(error),
        }),
      );
    }
  }

  private async supersedeOtherRunObservations(
    manager: EntityManager,
    state: ProcessingState,
    runId: string,
  ): Promise<string[]> {
    const rows = await manager.query<Array<{ normalizedText: string }>>(
      SUPERSEDE_OTHER_RUNS_SQL,
      [state.message.raw.id, runId],
    );
    return rows.map((row) => row.normalizedText);
  }

  /** Inserts one observation; false when the same run span was already recorded. */
  private async insertObservation(
    manager: EntityManager,
    mention: UnknownMention,
    state: ProcessingState,
    runId: string,
  ): Promise<boolean> {
    const inserted = await manager.query<Array<{ id: string }>>(
      INSERT_OBSERVATION_SQL,
      [
        runId,
        state.message.raw.id,
        state.message.raw.sourceId,
        mention.text,
        mention.normalizedText,
        mention.start,
        mention.end,
        mention.semanticRole,
        mention.predictedThreatType,
        mention.confidence,
        state.decision.messageClass,
        JSON.stringify({
          text: mention.evidence,
          decision: state.decision.messageDecision,
          // The provider and model that answered (the fallback may answer).
          provider: state.llm.provider,
          model: state.llm.model,
          promptVersion: String(CLAIM_LINKING_PROMPT_VERSION),
          schemaVersion: CLAIM_LINKING_SCHEMA_VERSION,
        }),
        state.decision.threatEvents.length > 0,
      ],
    );
    return Array.isArray(inserted) && inserted.length > 0;
  }

  async list(input: {
    semanticRole?: UnknownSemanticRole;
    messageClass?: MessageClass;
    predictedThreatType?: ThreatType;
    minOccurrences?: number;
    minDistinctSources?: number;
    sort?: 'occurrenceCount' | 'lastSeenAt';
  }): Promise<UnknownTermCandidate[]> {
    const qb = this.candidates.createQueryBuilder('candidate');
    if (input.semanticRole) {
      qb.andWhere('candidate.semanticRole = :semanticRole', {
        semanticRole: input.semanticRole,
      });
    }
    if (input.minOccurrences != null) {
      qb.andWhere('candidate.occurrenceCount >= :minOccurrences', {
        minOccurrences: input.minOccurrences,
      });
    }
    if (input.minDistinctSources != null) {
      qb.andWhere('candidate.distinctSourceCount >= :minDistinctSources', {
        minDistinctSources: input.minDistinctSources,
      });
    }
    if (input.messageClass || input.predictedThreatType) {
      qb.innerJoin(
        UnknownTermObservation,
        'observation',
        'observation.normalized_text = candidate.normalized_text AND observation.superseded_at IS NULL',
      );
      if (input.messageClass) {
        qb.andWhere('observation.message_class = :messageClass', {
          messageClass: input.messageClass,
        });
      }
      if (input.predictedThreatType) {
        qb.andWhere(
          'observation.predicted_threat_type = :predictedThreatType',
          {
            predictedThreatType: input.predictedThreatType,
          },
        );
      }
      qb.distinct(true);
    }
    if (input.sort === 'lastSeenAt') {
      qb.orderBy('candidate.lastSeenAt', 'DESC');
    } else {
      qb.orderBy('candidate.occurrenceCount', 'DESC');
    }
    return qb.take(CANDIDATE_LIST_LIMIT).getMany();
  }

  private async refreshCandidateAggregates(
    manager: EntityManager,
    normalizedText: string,
  ): Promise<void> {
    const stats = await manager.query<
      Array<{
        occurrenceCount: number;
        distinctSourceCount: number;
        actionableCount: number;
        nonActionableCount: number;
      }>
    >(
      `
      SELECT
        COUNT(*)::int AS "occurrenceCount",
        COUNT(DISTINCT source_id)::int AS "distinctSourceCount",
        COUNT(*) FILTER (
          WHERE (evidence->>'decision') = $2
        )::int AS "actionableCount",
        COUNT(*) FILTER (
          WHERE (evidence->>'decision') = $3
        )::int AS "nonActionableCount"
      FROM unknown_term_observations
      WHERE normalized_text = $1
        AND superseded_at IS NULL
      `,
      [
        normalizedText,
        MessageDecision.ACTIONABLE,
        MessageDecision.NON_ACTIONABLE,
      ],
    );
    const distribution = await manager.query<
      UnknownTermTypeDistributionEntry[]
    >(
      `
      SELECT
        predicted_threat_type AS "threatType",
        COUNT(*)::int AS count,
        AVG(prediction_confidence)::float AS "avgConfidence",
        evidence->>'provider' AS provider,
        evidence->>'model' AS model,
        evidence->>'promptVersion' AS "promptVersion",
        evidence->>'schemaVersion' AS "schemaVersion"
      FROM unknown_term_observations
      WHERE normalized_text = $1
        AND superseded_at IS NULL
      GROUP BY
        predicted_threat_type,
        evidence->>'provider',
        evidence->>'model',
        evidence->>'promptVersion',
        evidence->>'schemaVersion'
      `,
      [normalizedText],
    );
    await manager.getRepository(UnknownTermCandidate).update(
      { normalizedText },
      {
        occurrenceCount: stats[0]?.occurrenceCount ?? 0,
        distinctSourceCount: stats[0]?.distinctSourceCount ?? 0,
        actionableCount: stats[0]?.actionableCount ?? 0,
        nonActionableCount: stats[0]?.nonActionableCount ?? 0,
        threatTypeDistribution: distribution ?? [],
      },
    );
  }
}
