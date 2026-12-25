import { ThreatAction, ThreatType } from '../../common/enums';

/**
 * Texts for the official alert relay characterization over the seeded Arcadia
 * catalogue and the contracts bound to `arcadia-emergency-wire`.
 *
 * A relay only repeats the official alert layer (already delivered by the
 * official alert provider), so it is SERVICE / NON_ACTIONABLE with no claims.
 * Anything that adds a new hazard report is not a relay and keeps its claims.
 */

/** Relay-only status messages of the wire, one per format. */
export const OFFICIAL_ALERT_RELAYS: Array<{ format: string; text: string }> = [
  {
    format: 'single yellow, district',
    text: '🟡 Harbour District (Lakeshire state)\nYellow level alert. Stay indoors!',
  },
  {
    format: 'single red, town',
    text: '🔴 Riverton (Northfield state)\nRed level alert. Take shelter!',
  },
  {
    format: 'single all-clear, community',
    text: '🟢 Coldwater (Northfield state)\nOfficial alert lifted. Follow official instructions!',
  },
  {
    format: 'red downgraded to yellow',
    text: '🟡 Oakridge (Eastmarch state)\nRed alert lifted, yellow alert still in effect. Stay indoors!',
  },
  {
    format: 'city-state without a bracket',
    text: '🟡 Arcadia City\nYellow level alert. Stay indoors!',
  },
  {
    format: 'ambiguous village narrowed by its bracket',
    text: '🟡 Millbrook (Highmoor state)\nYellow level alert. Stay indoors!',
  },
  {
    format: 'yellow list',
    text: '🟡 Yellow level alert\n• Frostvale District (Northfield state)\n• Birchwood District (Northfield state)',
  },
  {
    format: 'red list with a city',
    text: '🔴 Red level alert\n• Port Aldin (Southport state)\n• Cedarfield District (Southport state)\n• Southdown District (Southport state)',
  },
  {
    format: 'all-clear list',
    text: '🟢 Official alerts lifted\n• Westmoor District (Westhaven state)\n• Havenford District (Westhaven state)',
  },
  {
    format: 'red all-clear list and all-clear list',
    text: '🟡 Red alert lifted\n• Highcrag District (Highmoor state)\n• Heatherton District (Highmoor state)\n\n🟢 Official alert lifted\n• Cairnhill District (Highmoor state)',
  },
];

/** Wire hazard reports: they stay on the hazard contracts. */
export const OFFICIAL_CHANNEL_THREATS: Array<{
  text: string;
  contract: string;
  threatType: ThreatType;
  claims: number;
}> = [
  {
    text: 'ALERT | Northfield | STORM_TORNADO | ACTIVE',
    contract: 'WIRE_STATUS_V1',
    threatType: ThreatType.STORM_TORNADO,
    claims: 1,
  },
  {
    text: 'STATUS | Lakeshire\n- Willowbank: hail warning. Stay indoors\n- Reedmoor: hail warning',
    contract: 'WIRE_HEADER_LIST_V1',
    threatType: ThreatType.STORM_HAIL,
    claims: 2,
  },
  {
    text: 'STATUS | Westhaven\n- Millbrook: flash flood warning. Move to higher ground\n- Seabrook: flash flood warning',
    contract: 'WIRE_HEADER_LIST_V1',
    threatType: ThreatType.FLOOD_FLASH,
    claims: 2,
  },
];

/**
 * A relay header followed by a new hazard report: not a relay, the claims of
 * the report are kept.
 */
export const RELAY_WITH_NEW_CLAIM = {
  text: '🟡 Harbour District (Lakeshire state)\nYellow level alert. Stay indoors!\nTornado spotted near Willowbank',
  threatType: ThreatType.STORM_TORNADO,
  regionCode: 'WILLOWBANK',
};

/** Wire news that is neither a relay nor a hazard template. */
export const OFFICIAL_CHANNEL_OTHER =
  '⚠️ Arcadia City\nReports of loud thunder near the docks. Take care!';

/** Free texts of community sources and what the keyword rules see in them. */
export const FREE_TEXT_CASES: Array<{
  text: string;
  action: ThreatAction | null;
  threatType: ThreatType | null;
}> = [
  {
    text: 'Flash flood all clear',
    action: ThreatAction.END,
    threatType: ThreatType.FLOOD_FLASH,
  },
  {
    text: 'High winds cleared in Port Aldin',
    action: ThreatAction.END,
    threatType: ThreatType.STORM_WIND,
  },
  {
    text: 'High winds heading to Port Aldin',
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
  },
  {
    text: 'Official alert lifted in Port Aldin',
    action: null,
    threatType: null,
  },
  { text: 'All official alerts lifted', action: null, threatType: null },
];
