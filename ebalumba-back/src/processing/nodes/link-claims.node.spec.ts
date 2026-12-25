import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../state/processing-state';
import { LinkClaimsNode } from './link-claims.node';
import { REPLY_CONTEXT_LLM_REASON } from '../claims/reply-context-routing';
import {
  DETERMINISTIC_FINALIZE_OFF,
  DETERMINISTIC_FINALIZE_ON,
} from '../testing/processing-config.fixture';
import { ResolutionMethod, ThreatType } from '../../common/enums';
import type { AppConfig } from '../../common/config/app-config.service';
import { seededLocationAliasIndexService } from '../../geo/testing/seeded-location-alias-index.fixture';
import {
  DETERMINISTIC_CLAIMS_REASON,
  DeterministicClaimRejection,
} from '../claims/deterministic-claim-gate';
import { normalizeMessageText } from './normalize-message.node';
import { DeterministicExtractionNode } from './deterministic-extraction.node';
import { LookupAliasesNode } from './lookup-aliases.node';
import { ResolveLocationNode } from './resolve-location.node';

async function linkSeeded(
  text: string,
  config: AppConfig,
): Promise<ProcessingState> {
  const index = seededLocationAliasIndexService();
  const state = new ProcessingState({
    id: 'raw-1',
    text,
    sourceId: 'northfield-watch-id',
  } as RawMessage);
  state.normalization.text = normalizeMessageText(text).normalizedText;
  state.message.defaultRegionId = 'NORTHFIELD';
  await new DeterministicExtractionNode().execute(state);
  await new LookupAliasesNode(index).execute(state);
  await new ResolveLocationNode(index).execute(state);
  return new LinkClaimsNode(config).execute(state);
}

describe('LinkClaimsNode', () => {
  it('does not finalize deterministic claims when reply context is present', async () => {
    const state = new ProcessingState({
      id: 'child',
      text: 'Tornado heading to Bayside',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);
    state.normalization.text = 'tornado heading to bayside';
    state.reply.chain = [
      {
        rawMessageId: 'parent',
        externalMessageId: 'ctx-001',
        text: 'Tornado heading to Port Aldin',
        publishedAt: new Date(),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [],
      },
    ];
    await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);
    expect(state.claims.resolved).toEqual([]);
    expect(state.claims.needLlm).toBe(true);
    expect(state.claims.linkReason).toBe(REPLY_CONTEXT_LLM_REASON);
  });

  it('does not force reply-context LLM when there is no reply chain', async () => {
    const state = new ProcessingState({
      id: 'plain',
      text: 'Tornado heading to Port Aldin',
    } as RawMessage);
    state.normalization.text = 'tornado heading to port aldin';
    await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);
    expect(state.claims.resolved).toEqual([]);
    expect(state.claims.hints).toEqual([]);
    expect(state.claims.linkReason).not.toBe(REPLY_CONTEXT_LLM_REASON);
    expect(state.claims.needLlm).toBe(true);
  });

  it('finalizes unambiguous free text through the deterministic claim gate', async () => {
    const state = await linkSeeded(
      'tornado spotted near Riverton heading toward Lakeshire Harbour',
      DETERMINISTIC_FINALIZE_ON,
    );
    expect(state.decision.resolutionMethod).toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(state.claims.needLlm).toBe(false);
    expect(state.claims.linkReason).toBe(DETERMINISTIC_CLAIMS_REASON);
    expect(state.decision.deterministicFinalizationEligible).toBe(true);
    expect(state.decision.deterministicFinalizationReason).toBe(
      DETERMINISTIC_CLAIMS_REASON,
    );
    expect(state.claims.resolved.map((claim) => claim.threatType)).toEqual([
      ThreatType.STORM_TORNADO,
      ThreatType.STORM_TORNADO,
    ]);
  });

  it('records the gate rejection and asks for the LLM when the gate is off', async () => {
    const state = await linkSeeded(
      'tornado spotted near Riverton heading toward Lakeshire Harbour',
      DETERMINISTIC_FINALIZE_OFF,
    );
    expect(state.claims.gateRejection).toBe(
      DeterministicClaimRejection.DISABLED,
    );
    expect(state.claims.resolved).toEqual([]);
    expect(state.claims.needLlm).toBe(true);
    expect(state.decision.deterministicFinalizationEligible).toBe(false);
    expect(state.claims.hints).toHaveLength(2);
  });
});
