import { Logger } from '@nestjs/common';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  ClaimRejectionReason,
  LocationMentionRole,
  MovementDirection,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { ProcessingState } from '../../processing/state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { LocationMentionRoleSource } from '../../processing/claims/location-mention-roles';
import { ClaimLinker } from './claim-linker';
import { buildClaimLinkingInput } from './claim-linking.input';
import type { LlmBatchCoordinator } from '../batch/llm-batch.coordinator';
import { validatedClaimLinkingAnswer } from '../testing/claim-linking-answer';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';

const MIRRORLAKE_ID = 'community-mirrorlake';
const NORTHFIELD_ID = 'state-northfield';

function hit(
  id: string,
  phrase: string,
  type: RegionType,
  parentId: string | null,
): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: { id: `alias-${id}`, phrase },
    region: {
      id,
      type,
      name: phrase,
      parentId,
      code: null,
      districtName: null,
    },
    community:
      type === RegionType.COMMUNITY
        ? { id, type: RegionType.COMMUNITY, parentId }
        : null,
    state:
      type === RegionType.STATE
        ? { id, type: RegionType.STATE, name: phrase }
        : { id: parentId, type: RegionType.STATE },
    normalizedPhrase: phrase,
    firstToken: phrase.split(' ')[0],
  } as never;
}

function withCenter(
  phraseHit: IndexedLocationPhrase,
  center: [number, number],
): IndexedLocationPhrase {
  return {
    ...phraseHit,
    region: {
      ...phraseHit.region,
      center: { type: 'Point', coordinates: center },
    },
  };
}

function coordinatorReturning(
  data: Record<string, unknown>,
): LlmBatchCoordinator {
  return {
    invoke: jest.fn(async () => ({
      data: validatedClaimLinkingAnswer(data),
      thinkingSummary: null,
      usage: null,
      finishReason: 'STOP',
      rawMessage: null,
      cacheHit: false,
      llmCallId: 'call-1',
      provider: 'scripted',
      model: 'scripted-test',
    })),
  } as unknown as LlmBatchCoordinator;
}

describe('ClaimLinker role locking', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects an LLM TARGET claim that conflicts with a deterministic VIA mention', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const mirrorlake = hit(
      MIRRORLAKE_ID,
      'mirrorlake reservoir',
      RegionType.COMMUNITY,
      'state-lakeshire',
    );
    const northfield = hit(NORTHFIELD_ID, 'northfield', RegionType.STATE, null);
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Tornado via the Mirrorlake Reservoir exclusion zone heading toward Northfield',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    state.extraction.locationMentions = [
      {
        start: 16,
        end: 36,
        text: 'mirrorlake reservoir',
        normalizedPhrase: 'mirrorlake reservoir',
        resolvedHit: mirrorlake,
        candidates: [mirrorlake],
        role: LocationMentionRole.VIA,
        roleSource: LocationMentionRoleSource.PATH,
      },
      {
        start: 67,
        end: 77,
        text: 'northfield',
        normalizedPhrase: 'northfield',
        resolvedHit: northfield,
        candidates: [northfield],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_TORNADO,
            locationMentionText: null,
            regionId: MIRRORLAKE_ID,
            evidenceText: 'via mirrorlake reservoir',
            relationConfidence: 0.9,
            reasoningSummary: 'model overrode via',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_TORNADO,
            locationMentionText: null,
            regionId: NORTHFIELD_ID,
            evidenceText: 'heading toward northfield',
            relationConfidence: 0.9,
            reasoningSummary: 'target',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);

    expect(
      claims.some(
        (claim) =>
          claim.location.communityId === MIRRORLAKE_ID ||
          claim.location.stateId === MIRRORLAKE_ID,
      ),
    ).toBe(false);
    expect(claims.map((claim) => claim.location.stateId)).toEqual([
      NORTHFIELD_ID,
    ]);
    expect(state.claims.rejected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rejectionReason: ClaimRejectionReason.ROLE_CONFLICT,
          regionId: MIRRORLAKE_ID,
        }),
      ]),
    );
    expect(
      warn.mock.calls.some((args) => {
        const payload = String(args[0]);
        return (
          payload.includes('claim_linking_role_conflict') &&
          payload.includes(MIRRORLAKE_ID)
        );
      }),
    ).toBe(true);
  });

  it('rejects a VIA regionId claimed as TARGET even if locationMentionText is changed', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const mirrorlake = hit(
      MIRRORLAKE_ID,
      'mirrorlake reservoir',
      RegionType.COMMUNITY,
      'state-lakeshire',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'High winds via Mirrorlake Reservoir',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    state.extraction.locationMentions = [
      {
        start: 15,
        end: 35,
        text: 'mirrorlake reservoir',
        normalizedPhrase: 'mirrorlake reservoir',
        resolvedHit: mirrorlake,
        candidates: [mirrorlake],
        role: LocationMentionRole.VIA,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'northfield',
            regionId: MIRRORLAKE_ID,
            evidenceText: 'via mirrorlake reservoir',
            relationConfidence: 0.9,
            reasoningSummary: 'text spoof',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);

    expect(claims).toHaveLength(0);
    expect(
      warn.mock.calls.some((args) => {
        const payload = String(args[0]);
        return (
          payload.includes('claim_linking_role_conflict') &&
          payload.includes(MIRRORLAKE_ID)
        );
      }),
    ).toBe(true);
  });

  it('rejects a claim when regionId matches mentions with different PATH roles', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const mirrorlakeVia = hit(
      MIRRORLAKE_ID,
      'mirrorlake reservoir',
      RegionType.COMMUNITY,
      'state-lakeshire',
    );
    const mirrorlakeTarget = hit(
      MIRRORLAKE_ID,
      'mirrorlake',
      RegionType.COMMUNITY,
      'state-lakeshire',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'via mirrorlake reservoir heading toward mirrorlake',
      sourceId: 'source-1',
    } as RawMessage);
    state.extraction.locationMentions = [
      {
        start: 4,
        end: 24,
        text: 'mirrorlake reservoir',
        normalizedPhrase: 'mirrorlake reservoir',
        resolvedHit: mirrorlakeVia,
        candidates: [mirrorlakeVia],
        role: LocationMentionRole.VIA,
        roleSource: LocationMentionRoleSource.PATH,
      },
      {
        start: 40,
        end: 50,
        text: 'mirrorlake',
        normalizedPhrase: 'mirrorlake',
        resolvedHit: mirrorlakeTarget,
        candidates: [mirrorlakeTarget],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: null,
            regionId: MIRRORLAKE_ID,
            evidenceText: 'ambiguous',
            relationConfidence: 0.9,
            reasoningSummary: 'ambiguous path roles',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
        ],
      }),
    );

    expect((await agent.understand(state)).claims).toEqual([]);
    expect(
      warn.mock.calls.some((args) =>
        String(args[0]).includes('ambiguous_path_roles'),
      ),
    ).toBe(true);
  });

  it('accepts LLM movementDirection only on the TARGET claim', async () => {
    const portAldin = hit(
      'community-port-aldin',
      'port aldin',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    state.extraction.locationMentions = [
      {
        start: 18,
        end: 28,
        text: 'port aldin',
        normalizedPhrase: 'port aldin',
        resolvedHit: portAldin,
        candidates: [portAldin],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'port aldin',
            regionId: 'community-port-aldin',
            evidenceText: 'high winds toward port aldin',
            relationConfidence: 0.9,
            reasoningSummary: 'target',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            movementDirection: MovementDirection.WEST,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.location.communityId).toBe('community-port-aldin');
    expect(claims[0]?.movementDirection).toBe(MovementDirection.WEST);
  });

  it('prefers a unique deterministic direction over the LLM value', async () => {
    const riverton = hit(
      'community-riverton',
      'riverton',
      RegionType.COMMUNITY,
      'state-northfield',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Storm toward Riverton from the south',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    const start = state.normalization.text.indexOf('riverton');
    state.extraction.locationMentions = [
      {
        start,
        end: start + 'riverton'.length,
        text: 'riverton',
        normalizedPhrase: 'riverton',
        resolvedHit: riverton,
        candidates: [riverton],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'riverton',
            regionId: 'community-riverton',
            evidenceText: 'storm toward riverton from the south',
            relationConfidence: 0.9,
            reasoningSummary: 'target',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            movementDirection: MovementDirection.SOUTH,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);
    expect(claims[0]?.movementDirection).toBe(MovementDirection.NORTH);
  });

  it('does not apply a prefix course from another threat over the LLM direction', async () => {
    const riverton = hit(
      'community-riverton',
      'riverton',
      RegionType.COMMUNITY,
      'state-northfield',
    );
    const coldwater = hit(
      'community-coldwater',
      'coldwater',
      RegionType.COMMUNITY,
      'state-northfield',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Storm on a westward course toward Riverton, flood toward Coldwater',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    const rivertonStart = state.normalization.text.indexOf('riverton');
    const coldwaterStart = state.normalization.text.indexOf('coldwater');
    const stormStart = state.normalization.text.indexOf('storm');
    const floodStart = state.normalization.text.indexOf('flood');
    state.extraction.locationMentions = [
      {
        start: rivertonStart,
        end: rivertonStart + 'riverton'.length,
        text: 'riverton',
        normalizedPhrase: 'riverton',
        resolvedHit: riverton,
        candidates: [riverton],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
      {
        start: coldwaterStart,
        end: coldwaterStart + 'coldwater'.length,
        text: 'coldwater',
        normalizedPhrase: 'coldwater',
        resolvedHit: coldwater,
        candidates: [coldwater],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    state.extraction.threatMentions = [
      {
        start: stormStart,
        end: stormStart + 'storm'.length,
        text: 'storm',
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_WIND,
        infoHorizon: null,
        scopeHint: null,
        mentionedModels: [],
        matchedRule: 'storm',
        priority: 1,
        specificity: 1,
      },
      {
        start: floodStart,
        end: floodStart + 'flood'.length,
        text: 'flood',
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.FLOOD,
        infoHorizon: null,
        scopeHint: null,
        mentionedModels: [],
        matchedRule: 'flood',
        priority: 1,
        specificity: 1,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'riverton',
            regionId: 'community-riverton',
            evidenceText: 'storm on a westward course toward riverton',
            relationConfidence: 0.9,
            reasoningSummary: 'storm',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            movementDirection: null,
          },
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.FLOOD,
            locationMentionText: 'coldwater',
            regionId: 'community-coldwater',
            evidenceText: 'flood toward coldwater',
            relationConfidence: 0.9,
            reasoningSummary: 'flood',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            movementDirection: MovementDirection.SOUTH,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);
    expect(claims.map((claim) => claim.location.communityId)).toEqual([
      'community-riverton',
      'community-coldwater',
    ]);
    expect(claims.map((claim) => claim.movementDirection)).toEqual([
      MovementDirection.WEST,
      MovementDirection.SOUTH,
    ]);
  });

  it('does not bind direction to a parenthetical STATE the LLM did not accept', async () => {
    const willowbank = hit(
      'community-willowbank',
      'willowbank',
      RegionType.COMMUNITY,
      'state-lakeshire',
    );
    const lakeshire = {
      ...hit('state-lakeshire', 'lakeshire state', RegionType.STATE, null),
      community: null,
      state: {
        id: 'state-lakeshire',
        type: RegionType.STATE,
        name: 'Lakeshire state',
      },
    } as IndexedLocationPhrase;
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Storm Willowbank (Lakeshire state) on a westward course',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    const willowbankStart = state.normalization.text.indexOf('willowbank');
    const stateStart = state.normalization.text.indexOf('lakeshire state');
    const stormStart = state.normalization.text.indexOf('storm');
    state.extraction.locationMentions = [
      {
        start: willowbankStart,
        end: willowbankStart + 'willowbank'.length,
        text: 'willowbank',
        normalizedPhrase: 'willowbank',
        resolvedHit: willowbank,
        candidates: [willowbank],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
      {
        start: stateStart,
        end: stateStart + 'lakeshire state'.length,
        text: 'lakeshire state',
        normalizedPhrase: 'lakeshire state',
        resolvedHit: lakeshire,
        candidates: [lakeshire],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    state.extraction.threatMentions = [
      {
        start: stormStart,
        end: stormStart + 'storm'.length,
        text: 'storm',
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_WIND,
        infoHorizon: null,
        scopeHint: null,
        mentionedModels: [],
        matchedRule: 'storm',
        priority: 1,
        specificity: 1,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'willowbank',
            regionId: 'community-willowbank',
            evidenceText: 'storm willowbank on a westward course',
            relationConfidence: 0.9,
            reasoningSummary: 'willowbank',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            movementDirection: null,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.location.communityId).toBe('community-willowbank');
    expect(claims[0]?.movementDirection).toBe(MovementDirection.WEST);
  });

  it('computes bearing to the LLM-selected TARGET, not candidates[0]', async () => {
    const portAldin = withCenter(
      hit(
        'community-port-aldin',
        'port aldin',
        RegionType.COMMUNITY,
        'state-southport',
      ),
      [30, 46.5],
    );
    const west = withCenter(
      hit(
        'community-millbrook-west',
        'millbrook',
        RegionType.COMMUNITY,
        'state-west',
      ),
      [20, 46.5],
    );
    const east = withCenter(
      hit(
        'community-millbrook-east',
        'millbrook',
        RegionType.COMMUNITY,
        'state-east',
      ),
      [40, 46.5],
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'High winds via Port Aldin heading toward Millbrook',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    const viaStart = state.normalization.text.indexOf('port aldin');
    const targetStart = state.normalization.text.indexOf('millbrook');
    state.extraction.locationMentions = [
      {
        start: viaStart,
        end: viaStart + 'port aldin'.length,
        text: 'port aldin',
        normalizedPhrase: 'port aldin',
        resolvedHit: portAldin,
        candidates: [portAldin],
        role: LocationMentionRole.VIA,
        roleSource: LocationMentionRoleSource.PATH,
      },
      {
        start: targetStart,
        end: targetStart + 'millbrook'.length,
        text: 'millbrook',
        normalizedPhrase: 'millbrook',
        resolvedHit: null,
        candidates: [west, east],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'millbrook',
            regionId: 'community-millbrook-east',
            evidenceText: 'heading toward millbrook',
            relationConfidence: 0.9,
            reasoningSummary: 'llm chose eastern millbrook',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.location.communityId).toBe('community-millbrook-east');
    expect(claims[0]?.movementDirection).toBe(MovementDirection.EAST);
  });

  it('stores OUTSIDE_ALLOWLIST and SOURCE_MISMATCH snapshots without secrets', async () => {
    const portAldin = hit(
      'community-port-aldin',
      'port aldin',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'One more going the same way',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    state.reply.chain = [
      {
        rawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        externalMessageId: 'ctx-001',
        text: 'High winds toward Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 18,
            end: 28,
            text: 'port aldin',
            normalizedPhrase: 'port aldin',
            resolvedHit: portAldin,
            candidates: [portAldin],
            role: LocationMentionRole.TARGET,
            roleSource: LocationMentionRoleSource.PATH,
          },
        ],
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        thoughtSignature: 'secret-signature',
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'port aldin',
            regionId: '00000000-0000-0000-0000-000000000000',
            evidenceText: 'outside',
            relationConfidence: 0.2,
            reasoningSummary: 'guess',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
            replyDepth: 1,
            contextRawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          },
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'port aldin',
            regionId: 'community-port-aldin',
            evidenceText: 'mismatch',
            relationConfidence: 0.2,
            reasoningSummary: 'wrong source',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);
    expect(claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        index: 0,
        rejectionReason: ClaimRejectionReason.OUTSIDE_ALLOWLIST,
        regionId: '00000000-0000-0000-0000-000000000000',
        locationSource: ClaimLocationSource.REPLY,
        contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
      }),
      expect.objectContaining({
        index: 1,
        rejectionReason: ClaimRejectionReason.SOURCE_MISMATCH,
        regionId: 'community-port-aldin',
        locationSource: ClaimLocationSource.CURRENT,
      }),
    ]);
    expect(JSON.stringify(state.claims.rejected)).not.toMatch(
      /thoughtSignature/i,
    );
  });

  it('requires a REPLY UUID to belong to the hinted ancestor allowlist', async () => {
    const portAldin = hit(
      'community-port-aldin',
      'port aldin',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const bayside = hit(
      'community-bayside',
      'bayside',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const parentA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const parentB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'One more going the same way',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
    state.reply.chain = [
      {
        rawMessageId: parentB,
        externalMessageId: 'ctx-b',
        text: 'Changed course toward Bayside',
        publishedAt: new Date('2026-09-15T10:01:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 22,
            end: 29,
            text: 'bayside',
            normalizedPhrase: 'bayside',
            resolvedHit: bayside,
            candidates: [bayside],
            role: LocationMentionRole.TARGET,
            roleSource: LocationMentionRoleSource.PATH,
          },
        ],
      },
      {
        rawMessageId: parentA,
        externalMessageId: 'ctx-a',
        text: 'High winds toward Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 2,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 18,
            end: 28,
            text: 'port aldin',
            normalizedPhrase: 'port aldin',
            resolvedHit: portAldin,
            candidates: [portAldin],
            role: LocationMentionRole.TARGET,
            roleSource: LocationMentionRoleSource.PATH,
          },
        ],
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'port aldin',
            regionId: 'community-port-aldin',
            evidenceText: 'wrong ancestor',
            relationConfidence: 0.9,
            reasoningSummary: 'port aldin from A',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
            replyDepth: 1,
            contextRawMessageId: parentB,
          },
        ],
      }),
    );

    const { claims } = await agent.understand(state);
    expect(claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.SOURCE_MISMATCH,
        regionId: 'community-port-aldin',
        locationSource: ClaimLocationSource.REPLY,
      }),
    ]);
  });

  it('rejects REPLY claims that omit replyDepth or contextRawMessageId', async () => {
    const portAldin = hit(
      'community-port-aldin',
      'port aldin',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const parentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'One more going the same way',
      sourceId: 'source-1',
    } as RawMessage);
    state.reply.chain = [
      {
        rawMessageId: parentId,
        externalMessageId: 'ctx-001',
        text: 'High winds toward Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 18,
            end: 28,
            text: 'port aldin',
            normalizedPhrase: 'port aldin',
            resolvedHit: portAldin,
            candidates: [portAldin],
            role: LocationMentionRole.TARGET,
            roleSource: LocationMentionRoleSource.PATH,
          },
        ],
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'port aldin',
            regionId: 'community-port-aldin',
            evidenceText: 'missing provenance',
            relationConfidence: 0.9,
            reasoningSummary: 'reply',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
            replyDepth: 1,
          },
        ],
      }),
    );
    expect((await agent.understand(state)).claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.SOURCE_MISMATCH,
        locationSource: ClaimLocationSource.REPLY,
      }),
    ]);
  });

  it('does not fall back from a mismatched replyDepth to contextRawMessageId', async () => {
    const portAldin = hit(
      'community-port-aldin',
      'port aldin',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const bayside = hit(
      'community-bayside',
      'bayside',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const parentA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const parentB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'One more going the same way',
      sourceId: 'source-1',
    } as RawMessage);
    state.reply.chain = [
      {
        rawMessageId: parentB,
        externalMessageId: 'ctx-b',
        text: 'Changed course toward Bayside',
        publishedAt: new Date('2026-09-15T10:01:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 22,
            end: 29,
            text: 'bayside',
            normalizedPhrase: 'bayside',
            resolvedHit: bayside,
            candidates: [bayside],
            role: LocationMentionRole.TARGET,
            roleSource: LocationMentionRoleSource.PATH,
          },
        ],
      },
      {
        rawMessageId: parentA,
        externalMessageId: 'ctx-a',
        text: 'High winds toward Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 2,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 18,
            end: 28,
            text: 'port aldin',
            normalizedPhrase: 'port aldin',
            resolvedHit: portAldin,
            candidates: [portAldin],
            role: LocationMentionRole.TARGET,
            roleSource: LocationMentionRoleSource.PATH,
          },
        ],
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'bayside',
            regionId: 'community-bayside',
            evidenceText: 'depth does not match id',
            relationConfidence: 0.9,
            reasoningSummary: 'mismatch',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
            replyDepth: 2,
            contextRawMessageId: parentB,
          },
        ],
      }),
    );
    expect((await agent.understand(state)).claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.SOURCE_MISMATCH,
        regionId: 'community-bayside',
        locationSource: ClaimLocationSource.REPLY,
      }),
    ]);
  });

  it('rejects CURRENT claims that still set reply provenance fields', async () => {
    const portAldin = hit(
      'community-port-aldin',
      'port aldin',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.extraction.locationMentions = [
      {
        start: 18,
        end: 28,
        text: 'port aldin',
        normalizedPhrase: 'port aldin',
        resolvedHit: portAldin,
        candidates: [portAldin],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'port aldin',
            regionId: 'community-port-aldin',
            evidenceText: 'current with reply fields',
            relationConfidence: 0.9,
            reasoningSummary: 'current',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.NONE,
            replyDepth: 1,
            contextRawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          },
        ],
      }),
    );
    expect((await agent.understand(state)).claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
        locationSource: ClaimLocationSource.CURRENT,
      }),
    ]);
  });

  it('rejects DEFAULT claims that still set reply provenance fields', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'High winds',
      sourceId: 'source-1',
    } as RawMessage);
    state.message.defaultRegionId = 'community-port-aldin';
    state.location.defaultClaimLocation = {
      countryId: null,
      stateId: 'state-southport',
      communityId: 'community-port-aldin',
      settlementId: null,
    };
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: null,
            regionId: 'community-port-aldin',
            evidenceText: 'default with reply fields',
            relationConfidence: 0.9,
            reasoningSummary: 'default',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
            locationSource: ClaimLocationSource.DEFAULT,
            contextRelation: ClaimContextRelation.NONE,
            replyDepth: 1,
            contextRawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          },
        ],
      }),
    );
    expect((await agent.understand(state)).claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
        locationSource: ClaimLocationSource.DEFAULT,
      }),
    ]);
  });

  it('rejects THREAT claims that include forecast minutes as INVALID_SCHEMA', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'flash flood warning within 2-3 hours',
      sourceId: 'source-1',
    } as RawMessage);
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.FLOOD,
            locationMentionText: null,
            regionId: null,
            evidenceText: 'within 2-3 hours',
            relationConfidence: 0.8,
            reasoningSummary: 'threat_with_forecast',
            unresolved: true,
            earliestMinutes: 120,
            latestMinutes: 180,
          },
        ],
      }),
    );
    expect((await agent.understand(state)).claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
      }),
    ]);
  });

  it('rejects INFO forecast without a horizon as INVALID_SCHEMA', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'possible hazard within 2-3 hours',
      sourceId: 'source-1',
    } as RawMessage);
    const agent = new ClaimLinker(
      coordinatorReturning({
        claims: [
          {
            kind: SignalKind.INFO,
            action: ThreatAction.UNKNOWN,
            threatType: null,
            locationMentionText: null,
            regionId: null,
            evidenceText: 'within 2-3 hours',
            relationConfidence: 0.8,
            reasoningSummary: 'info_forecast_no_horizon',
            unresolved: true,
            infoHorizon: null,
            earliestMinutes: 120,
            latestMinutes: 180,
          },
        ],
      }),
    );
    expect((await agent.understand(state)).claims).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
      }),
    ]);
  });
});

describe('buildClaimLinkingInput', () => {
  it('passes replyContext separately from currentMessage', () => {
    const state = new ProcessingState({
      id: 'raw-2',
      text: 'Changed course toward Bayside',
      sourceId: 'source-1',
    } as RawMessage);
    state.reply.chain = [
      {
        rawMessageId: 'parent-id',
        externalMessageId: 'ctx-001',
        text: 'High winds toward Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [],
      },
    ];
    const input = buildClaimLinkingInput(state, []);
    expect(input.currentMessage).toEqual({
      text: 'Changed course toward Bayside',
      publishedAt: null,
    });
    expect(input).not.toHaveProperty('untrustedMessage');
    expect(input.currentMessage.text).not.toContain(
      'High winds toward Port Aldin',
    );
    expect(input.replyContextChain).toEqual([
      {
        rawMessageId: 'parent-id',
        text: 'High winds toward Port Aldin',
        externalMessageId: 'ctx-001',
        publishedAt: '2026-09-15T10:00:00.000Z',
        depth: 1,
        relation: 'REPLY',
        locationMentions: [],
      },
    ]);
    expect(input.trustedContext.ambiguousLocationCandidates).toEqual([]);
  });
});

describe('ClaimLinker message understanding', () => {
  it('accepts an unknown MODEL span and a broad STORM_WIND claim without a second call', async () => {
    const pinecrest = hit(
      'community-pinecrest',
      'pinecrest',
      RegionType.COMMUNITY,
      'state-northfield',
    );
    const text =
      'Northgate take shelter, Thunderhead toward the city - course Victory Avenue, Pinecrest';
    const start = text.indexOf('Thunderhead');
    const invoke = jest.fn(async () => ({
      data: {
        decision: 'ACTIONABLE',
        messageClass: 'THREAT',
        decisionConfidence: 0.86,
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'pinecrest',
            regionId: 'community-pinecrest',
            evidenceText: 'thunderhead toward the city',
            relationConfidence: 0.9,
            reasoningSummary: 'broad storm',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
        ],
        unknownMentions: [
          {
            text: 'Thunderhead',
            start,
            end: start + 'Thunderhead'.length,
            semanticRole: 'MODEL',
            predictedThreatType: ThreatType.STORM_WIND,
            confidence: 0.8,
            evidence: 'unknown storm nickname',
          },
        ],
        evidence: 'actionable storm alert',
      },
      thinkingSummary: null,
      usage: null,
      finishReason: 'STOP',
      rawMessage: null,
      cacheHit: false,
      llmCallId: 'call-1',
    }));
    const state = new ProcessingState({
      id: 'raw-1',
      text,
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = text;
    state.extraction.locationMentions = [
      {
        start: text.indexOf('Pinecrest'),
        end: text.indexOf('Pinecrest') + 'Pinecrest'.length,
        text: 'pinecrest',
        normalizedPhrase: 'pinecrest',
        resolvedHit: pinecrest,
        candidates: [pinecrest],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    state.location.ambiguousHits = [pinecrest];
    const agent = new ClaimLinker({
      invoke,
    } as unknown as LlmBatchCoordinator);
    const result = await agent.understand(state);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(result.decision).toBe('ACTIONABLE');
    expect(result.claims).toHaveLength(1);
    expect(result.unknownMentions).toEqual([
      expect.objectContaining({
        text: 'Thunderhead',
        semanticRole: 'MODEL',
      }),
    ]);
    expect(state.location.ambiguousHits).toEqual([]);
    // Claim linking picked the tied candidate; the ambiguity agent never ran.
    expect(state.location.resolution?.method).toBe('CLAIM_LINKING');
  });

  it('rejects a hallucinated unknown span without dropping a valid claim', async () => {
    const portAldin = hit(
      'community-port-aldin',
      'port aldin',
      RegionType.COMMUNITY,
      'state-southport',
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = state.message.raw.text;
    state.extraction.locationMentions = [
      {
        start: 18,
        end: 28,
        text: 'port aldin',
        normalizedPhrase: 'port aldin',
        resolvedHit: portAldin,
        candidates: [portAldin],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const agent = new ClaimLinker(
      coordinatorReturning({
        decision: 'ACTIONABLE',
        messageClass: 'THREAT',
        decisionConfidence: 0.9,
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMentionText: 'port aldin',
            regionId: 'community-port-aldin',
            evidenceText: 'high winds toward port aldin',
            relationConfidence: 0.9,
            reasoningSummary: 'target',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
        ],
        unknownMentions: [
          {
            text: 'Cyclone',
            start: 0,
            end: 7,
            semanticRole: 'MODEL',
            predictedThreatType: null,
            confidence: 0.9,
            evidence: 'hallucinated',
          },
        ],
        evidence: 'ok',
      }),
    );
    const result = await agent.understand(state);
    expect(result.claims).toHaveLength(1);
    expect(result.unknownMentions).toEqual([]);
  });

  it('returns NON_ACTIONABLE weather with no claims', async () => {
    const agent = new ClaimLinker(
      coordinatorReturning({
        decision: 'NON_ACTIONABLE',
        messageClass: 'WEATHER',
        decisionConfidence: 0.95,
        claims: [],
        unknownMentions: [],
        evidence: 'weather',
      }),
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Port Aldin, sunny and warm outside right now',
      sourceId: 'source-1',
    } as RawMessage);
    const result = await agent.understand(state);
    expect(result.decision).toBe('NON_ACTIONABLE');
    expect(result.messageClass).toBe('WEATHER');
    expect(result.claims).toEqual([]);
  });
});
