import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BootstrapPhase } from '../bootstrap-phase';

/**
 * Applies the pending schema migrations (extensions, tables, indexes) before
 * anything reads or writes the database. Each migration runs in its own
 * transaction; a failure aborts the startup. Reports the applied migrations,
 * or nothing when the schema is already current.
 */
@Injectable()
export class DatabasePhase implements BootstrapPhase {
  readonly name = 'database';

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async run(): Promise<string | null> {
    const applied = await this.dataSource.runMigrations({
      transaction: 'each',
    });
    if (applied.length === 0) {
      return null;
    }
    return `Migrations applied: ${applied.map((migration) => migration.name).join(', ')}`;
  }
}
