enum ThreatType {
  unknown,
  storm,
  stormWind,
  stormTornado,
  stormLightning,
  stormHail,
  flood,
  floodFlash,
  floodCoastal,
  floodRiver,
  floodSurge,
  wildfire,
  roadIncident,
  outage,
  publicSafety,
  hazmat,
  radiation,
  custom,
}

enum SignalKind { threat, info }

enum ThreatScope {
  country,
  state,
  district,
  community,
  settlement,
  point,
  unknown,
}

enum InfoHorizon { shortLived, longLived }

enum InfoEventStatus { active, expired, unknown }

enum ThreatStatus { active, ended, stale, unknown }

String threatTypeApiName(ThreatType value) {
  switch (value) {
    case ThreatType.stormWind:
      return 'STORM_WIND';
    case ThreatType.stormTornado:
      return 'STORM_TORNADO';
    case ThreatType.stormLightning:
      return 'STORM_LIGHTNING';
    case ThreatType.stormHail:
      return 'STORM_HAIL';
    case ThreatType.flood:
      return 'FLOOD';
    case ThreatType.floodFlash:
      return 'FLOOD_FLASH';
    case ThreatType.floodCoastal:
      return 'FLOOD_COASTAL';
    case ThreatType.floodRiver:
      return 'FLOOD_RIVER';
    case ThreatType.floodSurge:
      return 'FLOOD_SURGE';
    case ThreatType.wildfire:
      return 'WILDFIRE';
    case ThreatType.roadIncident:
      return 'ROAD_INCIDENT';
    case ThreatType.outage:
      return 'OUTAGE';
    case ThreatType.publicSafety:
      return 'PUBLIC_SAFETY';
    case ThreatType.hazmat:
      return 'HAZMAT';
    case ThreatType.radiation:
      return 'RADIATION';
    case ThreatType.custom:
      return 'CUSTOM';
    case ThreatType.storm:
      return 'STORM';
    case ThreatType.unknown:
      return 'UNKNOWN';
  }
}

ThreatType threatTypeFromString(String value) {
  switch (value) {
    case 'STORM_WIND':
      return ThreatType.stormWind;
    case 'STORM_TORNADO':
      return ThreatType.stormTornado;
    case 'STORM_LIGHTNING':
      return ThreatType.stormLightning;
    case 'STORM_HAIL':
      return ThreatType.stormHail;
    case 'FLOOD':
      return ThreatType.flood;
    case 'FLOOD_FLASH':
      return ThreatType.floodFlash;
    case 'FLOOD_COASTAL':
      return ThreatType.floodCoastal;
    case 'FLOOD_RIVER':
      return ThreatType.floodRiver;
    case 'FLOOD_SURGE':
      return ThreatType.floodSurge;
    case 'WILDFIRE':
      return ThreatType.wildfire;
    case 'ROAD_INCIDENT':
      return ThreatType.roadIncident;
    case 'OUTAGE':
      return ThreatType.outage;
    case 'PUBLIC_SAFETY':
      return ThreatType.publicSafety;
    case 'HAZMAT':
      return ThreatType.hazmat;
    case 'RADIATION':
      return ThreatType.radiation;
    case 'CUSTOM':
      return ThreatType.custom;
    case 'STORM':
      return ThreatType.storm;
    default:
      return ThreatType.unknown;
  }
}

String signalKindApiName(SignalKind value) {
  switch (value) {
    case SignalKind.threat:
      return 'THREAT';
    case SignalKind.info:
      return 'INFO';
  }
}

SignalKind signalKindFromString(String value) {
  switch (value) {
    case 'INFO':
      return SignalKind.info;
    default:
      return SignalKind.threat;
  }
}

ThreatScope threatScopeFromString(String? value) {
  switch (value?.toUpperCase()) {
    case 'COUNTRY':
      return ThreatScope.country;
    case 'STATE':
      return ThreatScope.state;
    case 'DISTRICT':
      return ThreatScope.district;
    case 'COMMUNITY':
      return ThreatScope.community;
    case 'SETTLEMENT':
      return ThreatScope.settlement;
    case 'POINT':
      return ThreatScope.point;
    default:
      return ThreatScope.unknown;
  }
}

InfoHorizon infoHorizonFromString(String? value) {
  switch (value?.toUpperCase()) {
    case 'LONG_LIVED':
      return InfoHorizon.longLived;
    default:
      return InfoHorizon.shortLived;
  }
}

InfoEventStatus infoEventStatusFromString(String? value) {
  switch (value?.toUpperCase()) {
    case 'EXPIRED':
      return InfoEventStatus.expired;
    case 'ACTIVE':
      return InfoEventStatus.active;
    default:
      return InfoEventStatus.unknown;
  }
}
