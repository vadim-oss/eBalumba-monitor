import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from '../../common/config/configuration';
import { CommonModule } from '../../common/common.module';
import { DatabaseModule } from '../../database/database.module';
import { RagCorpusModule } from '../../rag/corpus/rag-corpus.module';

/**
 * rag:corpus:bootstrap and rag:eval --golden: the labeled corpus over the
 * database the backend migrated and seeded, without AppModule (no seeding,
 * workers or ingestion run from the CLI).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
    }),
    CommonModule,
    DatabaseModule.forRoot(),
    RagCorpusModule,
  ],
})
export class RagCorpusCliModule {}
