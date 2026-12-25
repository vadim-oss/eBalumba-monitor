import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/core/notifications/hazard_sound_class.dart';
import 'package:ebalumba_front/features/location/domain/community_label.dart';
import 'package:ebalumba_front/features/threats/domain/movement_direction.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:latlong2/latlong.dart';

class ThreatEvent {
  const ThreatEvent({
    required this.id,
    required this.version,
    required this.threatType,
    required this.status,
    required this.title,
    required this.icon,
    required this.color,
    required this.speechLabel,
    required this.regionName,
    required this.lastEvidenceAt,
    this.soundClass = HazardSoundClass.alert,
    this.scopeType = ThreatScope.unknown,
    this.communityId,
    this.districtId,
    this.markerPoint,
    this.movementDirection,
  });

  final String id;
  final int version;
  final ThreatType threatType;
  final ThreatStatus status;
  final String title;
  final String icon;
  final String color;
  final String speechLabel;

  /// Notification class from the catalogue (`display.sound`).
  final HazardSoundClass soundClass;
  final String regionName;
  final DateTime lastEvidenceAt;

  final ThreatScope scopeType;
  final String? communityId;

  /// The event names a community, so it is drawn on that community's marker.
  bool get hasCommunity => communityId != null;

  /// District of the event's place; for an event without a community it keys the
  /// district marker.
  final String? districtId;

  /// Map point of an event without a community (the district's geometric center);
  /// community events use the community center from the catalog.
  final LatLng? markerPoint;
  final MovementDirection? movementDirection;

  bool get isNationwide => scopeType == ThreatScope.country;

  /// The event has its own map marker: a community or a district point.
  bool get hasMapMarker => hasCommunity || markerPoint != null;

  /// Null (and a log line) for an item that cannot be read, for example one
  /// without a valid `lastEvidenceAt`.
  static ThreatEvent? tryFromJson(Map<String, dynamic> json) {
    return guardSync(() => ThreatEvent.fromJson(json), fallback: null);
  }

  factory ThreatEvent.fromJson(Map<String, dynamic> json) {
    final region = asJsonMap(json['region']);
    final display = asJsonMap(json['display']);
    final statusRaw = json['status']?.toString().toUpperCase();
    final scopeType = threatScopeFromString(json['scopeType']?.toString());
    final countryName = region['countryName']?.toString();
    final communityName = region['communityName']?.toString();
    final communityCenterName = region['communityCenterName']?.toString();
    final stateName = region['stateName']?.toString();

    return ThreatEvent(
      id: json['id']?.toString() ?? '',
      version: asInt(json['version']) ?? 1,
      threatType: threatTypeFromString(json['threatType']?.toString() ?? ''),
      status: ThreatStatus.values.firstWhere(
        (value) => value.name.toUpperCase() == statusRaw,
        orElse: () => ThreatStatus.unknown,
      ),
      title:
          display['title']?.toString() ??
          json['threatType']?.toString() ??
          threatTypeApiName(ThreatType.unknown),
      icon: display['icon']?.toString() ?? 'unknown',
      color: display['color']?.toString() ?? unknownThreatColorHex,
      speechLabel: display['speechLabel']?.toString() ?? '',
      soundClass: hazardSoundClassFromString(display['sound']?.toString()),
      regionName: scopeType == ThreatScope.country
          ? (countryName ?? '')
          : (communityName?.isNotEmpty == true
                ? communityLabel(
                    community: communityName!,
                    center: communityCenterName,
                  )
                : (stateName ?? '')),
      lastEvidenceAt: requireDateTime(json['lastEvidenceAt'], 'lastEvidenceAt'),
      scopeType: scopeType,
      communityId: region['communityId']?.toString(),
      districtId: region['districtId']?.toString(),
      markerPoint: parseGeoJsonPoint(json['markerPoint']),
      movementDirection: movementDirectionFromString(
        json['movementDirection']?.toString(),
      ),
    );
  }
}
