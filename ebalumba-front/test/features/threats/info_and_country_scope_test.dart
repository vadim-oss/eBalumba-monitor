import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('COUNTRY threat is nationwide and uses country name', () {
    final event = ThreatEvent.fromJson({
      'id': 'threat-1',
      'version': 1,
      'threatType': 'FLOOD',
      'status': 'ACTIVE',
      'scopeType': 'COUNTRY',
      'lastEvidenceAt': '2026-01-01T00:00:00.000Z',
      'region': {
        'countryId': 'country-arcadia',
        'countryName': 'Arcadia',
        'stateId': null,
        'communityId': null,
      },
      'display': {
        'title': 'Flood',
        'icon': 'flood',
        'color': '#E74C3C',
        'speechLabel': 'flood',
      },
    });

    expect(event.isNationwide, isTrue);
    expect(event.hasCommunity, isFalse);
    expect(event.regionName, 'Arcadia');
  });

  test('INFO event keeps structured items and horizon', () {
    final event = InfoEvent.fromJson({
      'id': 'info-1',
      'version': 2,
      'status': 'ACTIVE',
      'horizon': 'SHORT_LIVED',
      'scopeType': 'COUNTRY',
      'summary': null,
      'lastEvidenceAt': '2026-01-01T00:00:00.000Z',
      'expiresAt': '2026-01-01T01:00:00.000Z',
      'region': {
        'countryId': 'country-arcadia',
        'countryName': 'Arcadia',
        'stateId': null,
      },
      'items': [
        {
          'signalId': 's1',
          'threatType': 'FLOOD_COASTAL',
          'confidence': 0.8,
          'mentionedModels': ['Storm Ada'],
          'evidenceText': 'Storm Ada making landfall',
        },
      ],
    });

    expect(event.horizon, InfoHorizon.shortLived);
    expect(event.scopeType, ThreatScope.country);
    expect(event.items, hasLength(1));
    expect(event.items.single.threatType, ThreatType.floodCoastal);
    expect(event.items.single.mentionedModels, ['Storm Ada']);
    expect(event.regionName, 'Arcadia');
  });
}
