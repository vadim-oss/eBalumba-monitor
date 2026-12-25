import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** Extensions the RAG tables depend on (created by the initial migration). */
const RAG_REQUIRED_EXTENSIONS = ['postgis', 'vector', 'pg_trgm'] as const;

/**
 * Read-only view of the database objects RAG relies on beyond its tables,
 * used by the health endpoint. The objects themselves (extensions, the HNSW
 * and trigram indexes) are created by the migrations.
 */
@Injectable()
export class RagSchema {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** True when every required extension is installed. */
  async healthCheck(): Promise<boolean> {
    try {
      const rows = await this.dataSource.query<Array<{ extname: string }>>(
        'SELECT extname FROM pg_extension WHERE extname = ANY($1::text[])',
        [[...RAG_REQUIRED_EXTENSIONS]],
      );
      return rows.length === RAG_REQUIRED_EXTENSIONS.length;
    } catch {
      return false;
    }
  }
}
