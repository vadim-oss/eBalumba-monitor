import 'package:ebalumba_front/features/map/presentation/home_title_icons.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_test/flutter_test.dart';

ThreatEvent _event(String regionName) {
  return ThreatEvent(
    id: 'nationwide',
    version: 1,
    threatType: ThreatType.stormWind,
    status: ThreatStatus.active,
    title: 'High winds',
    icon: 'air',
    color: '#E74C3C',
    speechLabel: 'high winds',
    regionName: regionName,
    lastEvidenceAt: DateTime.utc(2026, 10, 5),
    scopeType: ThreatScope.country,
  );
}

void main() {
  test('the nationwide tooltip names the region when there is one', () {
    expect(nationwideThreatTooltip(_event('Arcadia')), 'High winds · Arcadia');
    expect(nationwideThreatTooltip(_event('')), 'High winds');
    expect(nationwideThreatTooltip(_event('  ')), 'High winds');
  });
}
