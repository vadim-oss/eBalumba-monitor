import { OfficialAlertLevel, SignalKind, ThreatType } from '../common/enums';

export function defaultThreatTypePreference(threatType: ThreatType): {
  threatType: ThreatType;
  displayEnabled: boolean;
  soundEnabled: boolean;
  textToSpeech: boolean;
} {
  return {
    threatType,
    displayEnabled: true,
    soundEnabled: threatType !== ThreatType.STORM_LIGHTNING,
    textToSpeech:
      threatType === ThreatType.STORM_WIND ||
      threatType === ThreatType.STORM_TORNADO ||
      threatType === ThreatType.STORM_HAIL,
  };
}

export function defaultOfficialAlertLevelPreferences(): Array<{
  alertLevel: OfficialAlertLevel;
  soundEnabled: boolean;
  textToSpeech: boolean;
}> {
  return [
    {
      alertLevel: OfficialAlertLevel.RED,
      soundEnabled: true,
      textToSpeech: true,
    },
    {
      alertLevel: OfficialAlertLevel.YELLOW,
      soundEnabled: false,
      textToSpeech: false,
    },
  ];
}

/**
 * Signal kinds an installation has preferences for. THREAT signals are
 * governed by the per-hazard-type preferences instead.
 */
export const PREFERENCE_SIGNAL_KINDS: readonly SignalKind[] = [SignalKind.INFO];

export function defaultSignalKindPreferences(): Array<{
  signalKind: SignalKind;
  displayEnabled: boolean;
  textToSpeech: boolean;
}> {
  return [
    {
      signalKind: SignalKind.INFO,
      displayEnabled: true,
      textToSpeech: false,
    },
  ];
}
