import { z } from 'zod';
import { InfoHorizon, SignalKind } from '../../common/enums';

export function refineClaimForecastContract(
  value: {
    kind: SignalKind;
    infoHorizon?: InfoHorizon | null;
    earliestMinutes?: number | null;
    latestMinutes?: number | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.kind === SignalKind.THREAT) {
    if (value.infoHorizon != null) {
      ctx.addIssue({
        code: 'custom',
        message: 'SignalKind.THREAT requires infoHorizon=null',
        path: ['infoHorizon'],
      });
    }
    if (value.earliestMinutes != null) {
      ctx.addIssue({
        code: 'custom',
        message: 'SignalKind.THREAT requires earliestMinutes=null',
        path: ['earliestMinutes'],
      });
    }
    if (value.latestMinutes != null) {
      ctx.addIssue({
        code: 'custom',
        message: 'SignalKind.THREAT requires latestMinutes=null',
        path: ['latestMinutes'],
      });
    }
  }
  if (value.earliestMinutes != null || value.latestMinutes != null) {
    if (value.kind !== SignalKind.INFO) {
      ctx.addIssue({
        code: 'custom',
        message: 'forecast minutes require SignalKind.INFO',
        path: ['kind'],
      });
    }
    if (value.infoHorizon == null) {
      ctx.addIssue({
        code: 'custom',
        message: 'forecast minutes require a non-null infoHorizon',
        path: ['infoHorizon'],
      });
    }
  }
  if (
    value.earliestMinutes != null &&
    value.latestMinutes != null &&
    value.earliestMinutes > value.latestMinutes
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'earliestMinutes must be <= latestMinutes',
      path: ['latestMinutes'],
    });
  }
}
