import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Region } from '../geo/entities/region.entity';
import { Signal } from './entities/signal.entity';
import { claimDistrictId, DistrictLookupRegion } from './signal-district';
import { ProcessingState } from '../processing/state/processing-state';
import { ClaimContextRelation, ResolutionMethod } from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { buildSignalPayload } from './signal-payload';
import { claimFingerprint } from '../processing/claims/claim-fingerprint';
import { shouldPersistClaim } from '../processing/claims/should-persist-claim';
import { shouldCreateSignals } from '../processing/claims/message-triage';

@Injectable()
export class SignalService {
  constructor(
    @InjectRepository(Signal)
    private readonly signals: Repository<Signal>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async persistFromState(state: ProcessingState): Promise<Signal[]> {
    const rows = persistableClaims(state);
    if (rows.length === 0) {
      state.decision.signals = [];
      return [];
    }

    const selected = state.location.resolution?.selected ?? [];
    const regionsById = await this.districtLookupRegions([
      ...rows.flatMap((claim) =>
        claim.location.communityId ? [claim.location.communityId] : [],
      ),
      ...selected.map((selection) => selection.regionId),
    ]);
    const payloads = rows.map((claim, index) =>
      buildSignalPayload({
        state,
        claim,
        claimIndex: claim.index ?? index,
        fingerprint: claimFingerprint(claim),
        districtId: claimDistrictId({ claim, selected, regionsById }),
      }),
    );

    const saved = await this.signals.manager.transaction((trx) =>
      saveSignals(trx.getRepository(Signal), payloads),
    );
    state.decision.signals = saved;
    return saved;
  }

  private async districtLookupRegions(
    ids: string[],
  ): Promise<Map<string, DistrictLookupRegion>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await this.regions.find({
      select: { id: true, type: true, parentId: true, districtId: true },
      where: { id: In(unique) },
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  findByRawMessageId(rawMessageId: string): Promise<Signal[]> {
    return this.signals.find({ where: { rawMessageId } });
  }
}

type SignalPayload = ReturnType<typeof buildSignalPayload>;

/**
 * Claims of the message that become Signals. Empty when the message does
 * not create Signals, or when a LOCAL_RAG decision would persist only part
 * of its claims.
 */
function persistableClaims(state: ProcessingState): ResolvedClaim[] {
  if (!shouldCreateSignals(state)) {
    return [];
  }
  const brokenReplyChain = state.reply.truncated || state.reply.missingAncestor;
  const rows = state.claims.resolved.filter(
    (claim) =>
      !(
        brokenReplyChain &&
        claim.contextRelation === ClaimContextRelation.REROUTE
      ) && shouldPersistClaim(claim),
  );
  if (
    state.decision.resolutionMethod === ResolutionMethod.LOCAL_RAG &&
    rows.length !== state.claims.resolved.length
  ) {
    return [];
  }
  return rows;
}

async function saveSignals(
  repo: Repository<Signal>,
  payloads: SignalPayload[],
): Promise<Signal[]> {
  const saved: Signal[] = [];
  for (const payload of payloads) {
    const existing = await repo.findOne({
      where: {
        rawMessageId: payload.rawMessageId,
        claimFingerprint: payload.claimFingerprint,
      },
    });
    if (existing) {
      Object.assign(existing, payload);
      saved.push(await repo.save(existing));
      continue;
    }
    saved.push(await repo.save(repo.create(payload)));
  }
  return saved;
}
