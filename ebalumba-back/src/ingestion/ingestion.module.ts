import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RawMessage } from './entities/raw-message.entity';
import { IngestionService } from './ingestion.service';
import { IngestionBootstrap } from './ingestion.bootstrap';
import { DemoIngestionController } from './demo-ingestion.controller';
import { ProcessingModule } from '../processing/processing.module';
import { SourceModule } from '../source/source.module';

/**
 * Entry point of every source message: stores it as a `RawMessage` (deduped by
 * source and external message id, edits and deletes tracked) and hands it to
 * the processing facade. Owns the demo ingestion endpoints and starts the
 * source adapters when the bootstrap reaches its ingestion phase.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([RawMessage]),
    ProcessingModule,
    SourceModule,
  ],
  controllers: [DemoIngestionController],
  providers: [IngestionService, IngestionBootstrap],
  exports: [IngestionService, IngestionBootstrap],
})
export class IngestionModule {}
