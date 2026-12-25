import { Inject, Injectable } from '@nestjs/common';
import { SOURCE_ADAPTERS } from '../../common/tokens';
import { SourceAdapter } from '../interfaces/source-adapter.interface';

@Injectable()
export class SourceAdapterRegistry {
  constructor(
    @Inject(SOURCE_ADAPTERS)
    private readonly adapters: SourceAdapter[],
  ) {}

  getAll(): SourceAdapter[] {
    return this.adapters;
  }
}
