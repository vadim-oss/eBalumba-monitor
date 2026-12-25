import { Injectable } from '@nestjs/common';
import { IngestionBootstrap } from '../../../ingestion/ingestion.bootstrap';
import { BootstrapPhase } from '../bootstrap-phase';

/** Starts the source adapters once sources, contracts and indexes exist. */
@Injectable()
export class IngestionPhase implements BootstrapPhase {
  readonly name = 'ingestion';

  constructor(private readonly ingestion: IngestionBootstrap) {}

  run(): Promise<string> {
    return this.ingestion.start();
  }
}
