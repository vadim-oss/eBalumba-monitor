import {
  MessageClass,
  MessageDecision,
  ResolutionMethod,
  SourceType,
  ThreatAction,
} from '../common/enums';
import {
  loadMessageStructureContractSeeds,
  loadSourceMessageStructureContractSeeds,
} from '../database/seed/message-structure-contract.loader';
import { seededLocationAliasIndexService } from '../geo/testing/seeded-location-alias-index.fixture';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import {
  FREE_TEXT_CASES,
  OFFICIAL_ALERT_RELAYS,
  OFFICIAL_CHANNEL_OTHER,
  OFFICIAL_CHANNEL_THREATS,
  RELAY_WITH_NEW_CLAIM,
} from './__fixtures__/official-alert-relay-cases';
import { needsMessageUnderstanding } from './claims/message-triage';
import type { AssignedStructureContract } from './contracts/structure-parse.types';
import { matchAssignedContracts } from './contracts/trusted-input-contract';
import { DeterministicExtractionNode } from './nodes/deterministic-extraction.node';
import { LinkClaimsNode } from './nodes/link-claims.node';
import { LookupAliasesNode } from './nodes/lookup-aliases.node';
import { normalizeMessageText } from './nodes/normalize-message.node';
import { ResolveLocationNode } from './nodes/resolve-location.node';
import { ProcessingState } from './state/processing-state';
import { DETERMINISTIC_FINALIZE_ON } from './testing/processing-config.fixture';

/**
 * Characterization of wire and community texts from normalization to claim
 * linking, with the seeded keyword rules, the seeded location index and the
 * contracts bound to the official wire source.
 */

const WIRE_SOURCE = 'arcadia-emergency-wire';
const INDEX_SERVICE = seededLocationAliasIndexService();

const SEEDS = loadMessageStructureContractSeeds();
/** The contract versions bound to the wire source, as on startup sync. */
const BOUND: AssignedStructureContract[] =
  loadSourceMessageStructureContractSeeds()
    .filter((binding) => binding.sourceExternalId === WIRE_SOURCE)
    .map((binding) => {
      const seed = SEEDS.find(
        (item) =>
          item.code === binding.contractCode &&
          item.version === binding.contractVersion,
      )!;
      return {
        definitionId: `id-${seed.code}@${seed.version}`,
        code: seed.code,
        version: seed.version,
        parserKey: seed.parserKey,
        parserVersion: seed.parserVersion,
        outputSchemaVersion: seed.outputSchemaVersion,
        enabled: true,
        priority: seed.priority,
        fullMatchRequired: seed.fullMatchRequired,
        supportsMultipleClaims: seed.supportsMultipleClaims,
        supportsReplySemantics: seed.supportsReplySemantics,
        config: seed.config,
        configHash: seed.configHash,
      };
    });

async function processText(
  text: string,
  officialChannel: boolean,
): Promise<ProcessingState> {
  const state = new ProcessingState({
    id: 'raw-1',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = normalizeMessageText(text).normalizedText;
  state.message.sourceType = SourceType.HTTP_API;
  state.message.sourceIsOfficial = officialChannel;
  await new DeterministicExtractionNode().execute(state);
  await new LookupAliasesNode(INDEX_SERVICE).execute(state);
  await new ResolveLocationNode(INDEX_SERVICE).execute(state);
  if (officialChannel) {
    matchAssignedContracts({ state, assigned: BOUND });
  }
  await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);
  return state;
}

describe('official alert relay characterization', () => {
  it.each(OFFICIAL_ALERT_RELAYS)(
    'finalizes the $format relay as SERVICE without claims, LLM or keyword hints',
    async ({ text }) => {
      const state = await processText(text, true);

      expect(state).toMatchObject({
        contract: { id: 'WIRE_OFFICIAL_RELAY_V1', validated: true },
        claims: {
          linkReason: 'official_alert_relay',
          needLlm: false,
          resolved: [],
        },
        decision: {
          resolutionMethod: ResolutionMethod.RULE,
          messageDecision: MessageDecision.NON_ACTIONABLE,
          messageClass: MessageClass.SERVICE,
        },
      });
      expect(needsMessageUnderstanding(state)).toBe(false);
      // The general all-clear gives no END keyword hint.
      expect(state.extraction.threatMentions).toEqual([]);
    },
  );

  it.each(OFFICIAL_CHANNEL_THREATS)(
    'keeps the wire hazard report $text on $contract',
    async ({ text, contract, threatType, claims }) => {
      const state = await processText(text, true);

      expect(state.contract.id).toBe(contract);
      expect(state.claims.needLlm).toBe(false);
      expect(state.claims.resolved).toHaveLength(claims);
      for (const claim of state.claims.resolved) {
        expect(claim).toMatchObject({
          threatType,
          action: ThreatAction.START,
        });
      }
    },
  );

  it('keeps the claims of a relay header followed by a new hazard report', async () => {
    const state = await processText(RELAY_WITH_NEW_CLAIM.text, true);

    expect(state.contract.id).not.toBe('WIRE_OFFICIAL_RELAY_V1');
    expect(state.decision.messageClass).not.toBe(MessageClass.SERVICE);
    expect(state.claims.resolved).toHaveLength(1);
    expect(state.claims.resolved[0]).toMatchObject({
      threatType: RELAY_WITH_NEW_CLAIM.threatType,
      action: ThreatAction.START,
      location: { communityId: RELAY_WITH_NEW_CLAIM.regionCode },
    });
  });

  it('leaves other news of the wire to message understanding', async () => {
    const state = await processText(OFFICIAL_CHANNEL_OTHER, true);

    expect(state.contract.id).not.toBe('WIRE_OFFICIAL_RELAY_V1');
    expect(state.claims.needLlm).toBe(true);
    expect(needsMessageUnderstanding(state)).toBe(true);
  });

  it.each(FREE_TEXT_CASES)(
    'reads $text of a community source as $action $threatType',
    async ({ text, action, threatType }) => {
      const state = await processText(text, false);

      expect(state.extraction.deterministic?.action ?? null).toBe(action);
      expect(state.extraction.deterministic?.threatType ?? null).toBe(
        threatType,
      );
    },
  );

  it('resolves Port Aldin in "High winds heading to Port Aldin"', async () => {
    const state = await processText('High winds heading to Port Aldin', false);

    expect(
      state.extraction.locationMentions.some(
        (mention) =>
          mention.normalizedPhrase === 'port aldin' &&
          mention.resolvedHit?.region.code === 'PORT_ALDIN',
      ),
    ).toBe(true);
  });
});
