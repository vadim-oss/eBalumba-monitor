import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { compileNamedSql } from '../../database/sql/named-sql';
import { qualifiedTable } from '../../database/sql/qualified-table';
import type { PipelineInsightDto } from '../dto/pipeline-insight.dto';
import { buildPipelineInsight } from './pipeline-insight.builder';
import {
  pipelineNodeDurationQuery,
  pipelineResolutionQuery,
  type PipelineNodeDurationRow,
  type PipelineResolutionRow,
} from './pipeline-insights.query';
import {
  PIPELINE_PERIOD_INTERVAL,
  resolvePipelineRange,
  type PipelineRangeInput,
} from './pipeline-period';

/**
 * Per-period pipeline numbers read from the stored understanding runs:
 * resolution counts, LLM requests, cache hits, batch sizes, budget waits,
 * fallbacks and node durations. Everything comes from
 * `message_understanding_runs`, so the numbers survive restarts and cover
 * every instance that wrote to the database.
 */
@Injectable()
export class PipelineInsightsService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Throws `InvalidPipelineRangeError` for an empty or oversized range. */
  async forRange(
    input: PipelineRangeInput,
    now: Date = new Date(),
  ): Promise<PipelineInsightDto> {
    const range = resolvePipelineRange(input, now);
    const params = {
      stride: PIPELINE_PERIOD_INTERVAL[range.period],
      from: range.from.toISOString(),
      to: range.to.toISOString(),
    };
    const runs = qualifiedTable(this.dataSource, 'message_understanding_runs');
    const [runRows, nodeRows] = await Promise.all([
      this.query<PipelineResolutionRow>(pipelineResolutionQuery(runs), params),
      this.query<PipelineNodeDurationRow>(
        pipelineNodeDurationQuery(runs),
        params,
      ),
    ]);
    return buildPipelineInsight(range, runRows, nodeRows);
  }

  private async query<Row>(
    sql: string,
    params: Record<string, unknown>,
  ): Promise<Row[]> {
    const { text, values } = compileNamedSql(sql, params);
    return this.dataSource.query<Row[]>(text, values);
  }
}
