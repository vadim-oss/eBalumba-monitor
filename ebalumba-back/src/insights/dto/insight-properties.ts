import {
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';

/** Property documentation shared by the claim and signal insight DTOs. */
export const ROLE_PROPERTY = {
  enum: LocationMentionRole,
  enumName: 'LocationMentionRole',
  description:
    'Role of the place in the movement: TARGET (where the hazard is or heads), ORIGIN (where it comes from), VIA (what it passes).',
  example: LocationMentionRole.TARGET,
} as const;

export const KIND_PROPERTY = {
  enum: SignalKind,
  enumName: 'SignalKind',
  description: 'THREAT (a hazard event) or INFO (an advisory).',
  example: SignalKind.THREAT,
} as const;

export const ACTION_PROPERTY = {
  enum: ThreatAction,
  enumName: 'ThreatAction',
  description:
    'START a hazard, UPDATE it, END it (all-clear), or UNKNOWN for advisories.',
  example: ThreatAction.START,
} as const;

export const HAZARD_PROPERTY = {
  enum: ThreatType,
  enumName: 'ThreatType',
  nullable: true,
  description: 'Hazard type; null when the claim names none.',
  example: ThreatType.STORM_TORNADO,
} as const;

export const LOCATION_SOURCE_PROPERTY = {
  enum: ClaimLocationSource,
  enumName: 'ClaimLocationSource',
  description:
    'Where the place came from: CURRENT (this message), REPLY (the message it replies to) or DEFAULT (the source default region).',
  example: ClaimLocationSource.CURRENT,
} as const;
