import 'package:ebalumba_front/core/notifications/hazard_sound_class.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';

ThreatEvent hazardEvent({
  String id = 'event-1',
  int version = 1,
  ThreatType type = ThreatType.stormTornado,
  ThreatStatus status = ThreatStatus.active,
  HazardSoundClass soundClass = HazardSoundClass.alarm,
  String speechLabel = 'tornado',
}) {
  return ThreatEvent(
    id: id,
    version: version,
    threatType: type,
    status: status,
    title: 'Tornado',
    icon: 'tornado',
    color: '#16A085',
    speechLabel: speechLabel,
    soundClass: soundClass,
    regionName: 'Lakeshire Harbour',
    lastEvidenceAt: DateTime.utc(2026, 10, 8, 9),
  );
}
