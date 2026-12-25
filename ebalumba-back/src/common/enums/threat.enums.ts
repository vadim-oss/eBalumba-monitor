export enum ThreatType {
  UNKNOWN = 'UNKNOWN',
  STORM = 'STORM',
  STORM_WIND = 'STORM_WIND',
  STORM_TORNADO = 'STORM_TORNADO',
  STORM_LIGHTNING = 'STORM_LIGHTNING',
  STORM_HAIL = 'STORM_HAIL',
  FLOOD = 'FLOOD',
  FLOOD_FLASH = 'FLOOD_FLASH',
  FLOOD_COASTAL = 'FLOOD_COASTAL',
  FLOOD_RIVER = 'FLOOD_RIVER',
  FLOOD_SURGE = 'FLOOD_SURGE',
  WILDFIRE = 'WILDFIRE',
  ROAD_INCIDENT = 'ROAD_INCIDENT',
  OUTAGE = 'OUTAGE',
  PUBLIC_SAFETY = 'PUBLIC_SAFETY',
  HAZMAT = 'HAZMAT',
  RADIATION = 'RADIATION',
  CUSTOM = 'CUSTOM',
}

export enum ThreatScope {
  COUNTRY = 'COUNTRY',
  STATE = 'STATE',
  DISTRICT = 'DISTRICT',
  COMMUNITY = 'COMMUNITY',
  SETTLEMENT = 'SETTLEMENT',
  POINT = 'POINT',
}

export enum InfoHorizon {
  SHORT_LIVED = 'SHORT_LIVED',
  LONG_LIVED = 'LONG_LIVED',
}

export enum InfoEventStatus {
  ACTIVE = 'ACTIVE',
  EXPIRED = 'EXPIRED',
}

export enum SignalKind {
  THREAT = 'THREAT',
  INFO = 'INFO',
}

export enum ThreatAction {
  START = 'START',
  UPDATE = 'UPDATE',
  END = 'END',
  UNKNOWN = 'UNKNOWN',
}

export enum ThreatStatus {
  ACTIVE = 'ACTIVE',
  ENDED = 'ENDED',
  STALE = 'STALE',
}

export enum ThreatEndReason {
  EXPLICIT_SIGNAL = 'EXPLICIT_SIGNAL',
  OFFICIAL_ALL_CLEAR = 'OFFICIAL_ALL_CLEAR',
  SOURCE_MESSAGE_EDITED = 'SOURCE_MESSAGE_EDITED',
  SOURCE_MESSAGE_DELETED = 'SOURCE_MESSAGE_DELETED',
  MERGED_REROUTE = 'MERGED_REROUTE',
  /** The source message is understood again (retry, reprocess, reply parent changed). */
  REPROCESSED = 'REPROCESSED',
}

export enum SignalRetractionReason {
  SOURCE_MESSAGE_EDITED = 'SOURCE_MESSAGE_EDITED',
  SOURCE_MESSAGE_DELETED = 'SOURCE_MESSAGE_DELETED',
  /** The source message is understood again (retry, reprocess, reply parent changed). */
  REPROCESSED = 'REPROCESSED',
}

export enum ThreatDetectionMatchType {
  EXACT = 'EXACT',
  REGEX = 'REGEX',
}

/** Compass heading of travel. Null on the domain objects means unknown. */
export enum MovementDirection {
  NORTH = 'NORTH',
  NORTH_EAST = 'NORTH_EAST',
  EAST = 'EAST',
  SOUTH_EAST = 'SOUTH_EAST',
  SOUTH = 'SOUTH',
  SOUTH_WEST = 'SOUTH_WEST',
  WEST = 'WEST',
  NORTH_WEST = 'NORTH_WEST',
}

export function isMovementDirection(
  value: string | null | undefined,
): value is MovementDirection {
  return (
    value != null &&
    (Object.values(MovementDirection) as string[]).includes(value)
  );
}

export function isInfoEventStatus(value: unknown): value is InfoEventStatus {
  return (
    typeof value === 'string' &&
    (Object.values(InfoEventStatus) as string[]).includes(value)
  );
}

export function isInfoHorizon(value: unknown): value is InfoHorizon {
  return (
    typeof value === 'string' &&
    (Object.values(InfoHorizon) as string[]).includes(value)
  );
}

export function isThreatType(value: unknown): value is ThreatType {
  return (
    typeof value === 'string' &&
    (Object.values(ThreatType) as string[]).includes(value)
  );
}

export function isThreatStatus(value: unknown): value is ThreatStatus {
  return (
    typeof value === 'string' &&
    (Object.values(ThreatStatus) as string[]).includes(value)
  );
}

export function isThreatEndReason(value: unknown): value is ThreatEndReason {
  return (
    typeof value === 'string' &&
    (Object.values(ThreatEndReason) as string[]).includes(value)
  );
}
