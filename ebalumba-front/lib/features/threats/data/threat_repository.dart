import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_catalog.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_state.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';

class ThreatRepository {
  ThreatRepository(this._api);

  final ApiClient _api;

  /// [includeCoverageGroup] adds the events of the selected state's coverage
  /// group (the state, its threat coverage parent and the states covered by
  /// either): a covered city state is shown like one of the state's
  /// communities.
  Future<List<ThreatEvent>> current({
    String? communityId,
    String? stateId,
    bool includeCoverageGroup = false,
  }) async {
    final response = await _api.get<List<dynamic>>(
      '/threats/current',
      query: {
        if (communityId != null) 'communityId': communityId,
        if (stateId != null) 'stateId': stateId,
        if (includeCoverageGroup) 'includeCoverageGroup': 'true',
      },
    );
    final data = response.data ?? [];
    return data
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .map(ThreatEvent.tryFromJson)
        .whereType<ThreatEvent>()
        .where((event) => event.id.isNotEmpty)
        .toList();
  }

  Future<List<InfoEvent>> currentInfo({
    String? communityId,
    String? stateId,
  }) async {
    final response = await _api.get<List<dynamic>>(
      '/info/current',
      query: {
        if (communityId != null) 'communityId': communityId,
        if (stateId != null) 'stateId': stateId,
      },
    );
    final data = response.data ?? [];
    return data
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .map(InfoEvent.tryFromJson)
        .whereType<InfoEvent>()
        .where((event) => event.id.isNotEmpty)
        .toList();
  }

  Future<OfficialAlertsSnapshot> officialAlertsSnapshot() async {
    final response = await _api.get<Map<String, dynamic>>(
      '/official-alerts/current',
    );
    final data = response.data ?? {};
    final alerts = jsonObjectsOf(data['alerts'])
        .map(OfficialAlertFill.fromJson)
        .where((alert) => alert.regionId.isNotEmpty)
        .toList();
    return OfficialAlertsSnapshot(
      alerts: alerts,
      catalog: parseOfficialAlertCatalog(data['catalog']),
    );
  }

  Future<List<ThreatTypeConfig>> catalog() async {
    final response = await _api.get<List<dynamic>>('/catalog/threat-types');
    return (response.data ?? [])
        .whereType<Map>()
        .map(
          (item) => ThreatTypeConfig.fromJson(Map<String, dynamic>.from(item)),
        )
        .where((item) => item.id.isNotEmpty)
        .toList();
  }
}
