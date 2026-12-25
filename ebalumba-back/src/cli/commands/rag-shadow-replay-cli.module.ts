import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from '../../common/config/configuration';
import { CommonModule } from '../../common/common.module';
import { DatabaseModule } from '../../database/database.module';
import { RagModule } from '../../rag/rag.module';

/**
 * rag:shadow:replay bootstrap: live Local RAG over the DB corpus through
 * `RagModule`, without AppModule or ProcessingModule. RagModule also provides
 * the background worker, but nothing here starts it (only the application
 * bootstrap starts workers).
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
    RagModule,
  ],
})
export class RagShadowReplayCliModule {}
