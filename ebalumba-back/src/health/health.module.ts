import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { RagModule } from '../rag/rag.module';
import { SourceModule } from '../source/source.module';

/**
 * `GET /health`: PostgreSQL reachable, required extensions installed (through
 * `RagSchema.healthCheck`), Redis reachable and the state of the source
 * adapters. Answers 503 while the database is not usable. Read-only.
 */
@Module({
  imports: [RagModule, SourceModule],
  controllers: [HealthController],
})
export class HealthModule {}
