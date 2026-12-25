import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/presentation/imprecise_threat_overlay.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

const _ashford = LatLng(45.71, -21.39);
const _greywater = LatLng(45.83, -22.31);

ThreatEvent _districtEvent({
  required String id,
  required String districtId,
  required LatLng point,
  ThreatType type = ThreatType.stormWind,
}) {
  return ThreatEvent(
    id: id,
    version: 1,
    threatType: type,
    status: ThreatStatus.active,
    title: 'High winds',
    icon: 'air',
    color: '#E74C3C',
    speechLabel: 'high winds',
    regionName: 'Eastmarch',
    lastEvidenceAt: DateTime.utc(2026, 10, 5),
    scopeType: ThreatScope.state,
    districtId: districtId,
    markerPoint: point,
  );
}

void main() {
  test('reads districtId and markerPoint of a district event', () {
    final event = ThreatEvent.fromJson({
      'id': 'event-1',
      'version': 2,
      'threatType': 'STORM_WIND',
      'status': 'ACTIVE',
      'scopeType': 'STATE',
      'region': {
        'stateId': 'state-eastmarch',
        'stateName': 'Eastmarch',
        'communityId': null,
        'districtId': 'district-ashford',
        'districtName': 'Ashford District',
      },
      'markerPoint': {
        'type': 'Point',
        'coordinates': [-21.39, 45.71],
      },
      'display': {'title': 'High winds'},
      'lastEvidenceAt': '2026-10-05T10:00:00Z',
    });

    expect(event.districtId, 'district-ashford');
    expect(event.markerPoint, _ashford);
    expect(event.hasCommunity, isFalse);
    expect(event.hasMapMarker, isTrue);
  });

  test('district events get one marker per district at the district point', () {
    final clusters = threatClustersFor(
      [
        _districtEvent(
          id: 'wind',
          districtId: 'district-ashford',
          point: _ashford,
        ),
        _districtEvent(
          id: 'flash-flood',
          districtId: 'district-ashford',
          point: _ashford,
          type: ThreatType.floodFlash,
        ),
        _districtEvent(
          id: 'greywater',
          districtId: 'district-greywater',
          point: _greywater,
        ),
      ],
      const <AdminRegion>[],
      catalog: const [
        ThreatTypeConfig(
          id: 'STORM_WIND',
          displayName: 'High winds',
          icon: 'air',
          speechLabel: 'high winds',
          severity: 80,
        ),
        ThreatTypeConfig(
          id: 'FLOOD_FLASH',
          displayName: 'Flash flood',
          icon: 'flood',
          speechLabel: 'flash flood',
          severity: 95,
        ),
      ],
    );

    expect(clusters, hasLength(2));
    final ashford = clusters.firstWhere((cluster) => cluster.point == _ashford);
    expect(ashford.events.map((event) => event.id), ['flash-flood', 'wind']);
    expect(
      clusters
          .firstWhere((cluster) => cluster.point == _greywater)
          .events
          .map((event) => event.id),
      ['greywater'],
    );
  });

  testWidgets('a district event with a marker gets no state chip', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: ImpreciseThreatOverlay(
            events: [
              _districtEvent(
                id: 'district',
                districtId: 'district-ashford',
                point: _ashford,
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.textContaining('Eastmarch'), findsNothing);
  });
}
