import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SourceType } from '../../common/enums';
import type { Source } from '../../source/entities/source.entity';
import type { ProcessingState } from '../state/processing-state';
import { SourceMessageStructureContract } from '../entities/source-message-structure-contract.entity';
import { matchAssignedContracts } from './trusted-input-contract';
import type { AssignedStructureContract } from './structure-parse.types';

@Injectable()
export class MessageStructureMatchingService {
  private readonly logger = new Logger(MessageStructureMatchingService.name);

  constructor(
    @InjectRepository(SourceMessageStructureContract)
    private readonly bindings: Repository<SourceMessageStructureContract>,
  ) {}

  /**
   * Tries the contracts bound to the message's source. Eligibility depends on
   * the source's trust (official sources only), not on how its messages
   * arrive: a Telegram channel and an HTTP wire feed are treated alike. Mock
   * sources never use contracts.
   */
  async match(state: ProcessingState, source: Source | null): Promise<void> {
    if (!source || source.type === SourceType.DATASET) {
      matchAssignedContracts({ state, assigned: [] });
      if (source) {
        state.decision.deterministicFinalizationReason = 'mock_source';
      }
      return;
    }
    if (source.isOfficial !== true) {
      matchAssignedContracts({ state, assigned: [] });
      state.decision.deterministicFinalizationReason = 'not_official';
      return;
    }
    const rows = await this.bindings.find({
      where: { sourceId: source.id, enabled: true },
      relations: { contract: true },
    });
    const assigned: AssignedStructureContract[] = rows
      .filter((row) => row.contract?.enabled)
      .map((row) => ({
        definitionId: row.contract.id,
        code: row.contract.code,
        version: row.contract.version,
        parserKey: row.contract.parserKey,
        parserVersion: row.contract.parserVersion,
        outputSchemaVersion: row.contract.outputSchemaVersion,
        enabled: row.enabled && row.contract.enabled,
        priority: row.priorityOverride ?? row.contract.priority,
        fullMatchRequired: row.contract.fullMatchRequired,
        supportsMultipleClaims: row.contract.supportsMultipleClaims,
        supportsReplySemantics: row.contract.supportsReplySemantics,
        config: row.contract.config,
        configHash: row.contract.configHash,
      }));
    if (assigned.length === 0) {
      this.logger.debug(
        JSON.stringify({
          event: 'structure_contracts_none_assigned',
          sourceId: source.id,
          externalId: source.externalId,
        }),
      );
    }
    matchAssignedContracts({ state, assigned });
  }
}
