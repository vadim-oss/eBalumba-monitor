export enum LocationMode {
  MANUAL = 'MANUAL',
  DETECT_ON_REQUEST = 'DETECT_ON_REQUEST',
  FOLLOW_LOCATION = 'FOLLOW_LOCATION',
}

export enum RegionType {
  COUNTRY = 'COUNTRY',
  STATE = 'STATE',
  DISTRICT = 'DISTRICT',
  COMMUNITY = 'COMMUNITY',
  SETTLEMENT = 'SETTLEMENT',
}

/**
 * Provenance of a catalogue row: every alias, detection rule and structure
 * contract is written by the seed sync.
 */
export enum SeedOrigin {
  SEED = 'SEED',
}

/**
 * What an alias phrase is. `SETTLEMENT` is a settlement name pointing at its
 * community (it carries the settlement kind and centre flag); `NAME` is the
 * name of an area region; the rest are alternative forms.
 */
export enum AliasKind {
  NAME = 'NAME',
  SETTLEMENT = 'SETTLEMENT',
  NICKNAME = 'NICKNAME',
  ABBREVIATION = 'ABBREVIATION',
  COLLOQUIAL = 'COLLOQUIAL',
  MISSPELLING = 'MISSPELLING',
}

export enum LocationMentionRole {
  TARGET = 'TARGET',
  VIA = 'VIA',
  ORIGIN = 'ORIGIN',
}
