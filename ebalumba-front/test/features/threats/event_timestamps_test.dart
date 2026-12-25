import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> _threat({Object? lastEvidenceAt}) => {
  'id': 'tornado-1',
  'version': 1,
  'threatType': 'STORM_TORNADO',
  'status': 'ACTIVE',
  'scopeType': 'STATE',
  if (lastEvidenceAt != null) 'lastEvidenceAt': lastEvidenceAt,
  'region': {'stateId': 'LAKESHIRE', 'stateName': 'Lakeshire'},
};

Map<String, dynamic> _info({Object? lastEvidenceAt, Object? expiresAt}) => {
  'id': 'info-1',
  'version': 1,
  'status': 'ACTIVE',
  'horizon': 'SHORT_LIVED',
  'scopeType': 'STATE',
  'summary': 'Advisory',
  if (lastEvidenceAt != null) 'lastEvidenceAt': lastEvidenceAt,
  if (expiresAt != null) 'expiresAt': expiresAt,
  'region': {'stateId': 'LAKESHIRE', 'stateName': 'Lakeshire'},
  'items': <dynamic>[],
};

void main() {
  test('a hazard keeps the time the server sent', () {
    final event = ThreatEvent.tryFromJson(
      _threat(lastEvidenceAt: '2026-10-26T10:00:00Z'),
    );

    expect(event?.lastEvidenceAt, DateTime.utc(2026, 10, 26, 10));
  });

  test('a hazard without a valid lastEvidenceAt is skipped', () {
    expect(ThreatEvent.tryFromJson(_threat()), isNull);
    expect(ThreatEvent.tryFromJson(_threat(lastEvidenceAt: 'soon')), isNull);
  });

  test('an information item needs both of its timestamps', () {
    const at = '2026-10-26T10:00:00Z';
    const until = '2026-10-26T11:00:00Z';

    final valid = InfoEvent.tryFromJson(
      _info(lastEvidenceAt: at, expiresAt: until),
    );
    expect(valid?.expiresAt, DateTime.utc(2026, 10, 26, 11));
    expect(InfoEvent.tryFromJson(_info(lastEvidenceAt: at)), isNull);
    expect(InfoEvent.tryFromJson(_info(expiresAt: until)), isNull);
    expect(
      InfoEvent.tryFromJson(_info(lastEvidenceAt: at, expiresAt: 'later')),
      isNull,
    );
  });
}
