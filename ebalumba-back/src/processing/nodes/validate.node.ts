import { Injectable, Logger } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import {
  ResolvedClaimSchema,
  type ResolvedClaim,
} from '../../ai/schemas/resolved-claim.schema';
import { ResolutionMethod } from '../../common/enums';
import { rejectedInvalidSchemaClaim } from '../claims/rejected-claim';
import { LocalRagContractViolation } from '../local-rag-contract-violation';
import { PipelineNodeBase } from './pipeline-node';

/**
 * Re-validates every resolved claim against `ResolvedClaimSchema`. A claim
 * that fails is moved to the rejected claims (`INVALID_SCHEMA`) and logged;
 * for a Local RAG result any failure is a contract violation instead.
 */
@Injectable()
export class ValidateNode extends PipelineNodeBase {
  readonly name = 'validate';
  private readonly logger = new Logger(ValidateNode.name);

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const accepted: ResolvedClaim[] = [];
    const invalid: Array<{ index: number; claim: unknown; issues: number }> =
      [];
    state.claims.resolved.forEach((claim, position) => {
      const parsed = ResolvedClaimSchema.safeParse(claim);
      if (parsed.success) {
        accepted.push(parsed.data);
        return;
      }
      const index = typeof claim?.index === 'number' ? claim.index : position;
      invalid.push({ index, claim, issues: parsed.error.issues.length });
    });
    if (invalid.length === 0) {
      state.claims.resolved = accepted;
      return state;
    }
    if (state.decision.resolutionMethod === ResolutionMethod.LOCAL_RAG) {
      throw new LocalRagContractViolation(state, ['BUSINESS_VALIDATION']);
    }
    for (const item of invalid) {
      state.claims.rejected.push(
        rejectedInvalidSchemaClaim(item.index, item.claim),
      );
      this.logger.warn(
        JSON.stringify({
          event: 'resolved_claim_invalid',
          rawMessageId: state.message.raw.id,
          claimIndex: item.index,
          issues: item.issues,
        }),
      );
    }
    state.claims.resolved = accepted;
    return state;
  }
}
