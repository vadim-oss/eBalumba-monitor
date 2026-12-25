import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/community_label.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('communityLabel', () {
    test('puts the centre first and the community in brackets', () {
      expect(
        communityLabel(community: 'Frostvale Community', center: 'Frostvale'),
        'Frostvale (Frostvale Community)',
      );
    });

    test('does not repeat a centre named like its community', () {
      expect(
        communityLabel(
          community: 'Lakeshire Harbour',
          center: 'Lakeshire Harbour',
        ),
        'Lakeshire Harbour',
      );
      expect(
        communityLabel(community: 'Riverton', center: ' riverton '),
        'Riverton',
      );
    });

    test('keeps the community name without a known centre', () {
      expect(communityLabel(community: 'Coldwater', center: null), 'Coldwater');
      expect(communityLabel(community: 'Coldwater', center: '  '), 'Coldwater');
    });
  });

  group('AdminRegion.displayName', () {
    test('shows a community with its centre', () {
      final region = AdminRegion.fromJson({
        'id': 'c1',
        'name': 'Reedmoor Community',
        'type': 'COMMUNITY',
        'centerName': 'Ashby',
      });

      expect(region.displayName, 'Ashby (Reedmoor Community)');
      expect(AdminRegion.fromJson(region.toJson()).centerName, 'Ashby');
    });

    test(
      'keeps a community without a centre and other regions as they are',
      () {
        expect(
          AdminRegion.fromJson({
            'id': 'c2',
            'name': 'Coldwater',
            'type': 'COMMUNITY',
          }).displayName,
          'Coldwater',
        );
        expect(
          AdminRegion.fromJson({
            'id': 's1',
            'name': 'Arcadia City',
            'type': 'STATE',
            'centerName': 'Midtown',
          }).displayName,
          'Arcadia City',
        );
      },
    );
  });

  group('ThreatEvent.regionName', () {
    Map<String, dynamic> event(Map<String, dynamic> region, String scope) => {
      'id': 'e1',
      'version': 1,
      'threatType': 'WILDFIRE',
      'status': 'ACTIVE',
      'scopeType': scope,
      'lastEvidenceAt': '2026-10-06T11:03:11.000Z',
      'region': region,
    };

    test('shows a community event with its centre', () {
      final parsed = ThreatEvent.fromJson(
        event({
          'stateName': 'Eastmarch',
          'communityId': 'c1',
          'communityName': 'Greywater Community',
          'communityCenterName': 'Greywater',
        }, 'COMMUNITY'),
      );

      expect(parsed.regionName, 'Greywater (Greywater Community)');
    });

    test('shows a community whose centre has the same name once', () {
      final parsed = ThreatEvent.fromJson(
        event({
          'stateName': 'Lakeshire',
          'communityId': 'c1',
          'communityName': 'Lakeshire Harbour',
          'communityCenterName': 'Lakeshire Harbour',
        }, 'COMMUNITY'),
      );

      expect(parsed.regionName, 'Lakeshire Harbour');
    });

    test('keeps the community, state and country names otherwise', () {
      expect(
        ThreatEvent.fromJson(
          event({
            'stateName': 'Eastmarch',
            'communityId': 'c1',
            'communityName': 'Coldwater',
          }, 'COMMUNITY'),
        ).regionName,
        'Coldwater',
      );
      expect(
        ThreatEvent.fromJson(
          event({'stateName': 'Eastmarch'}, 'STATE'),
        ).regionName,
        'Eastmarch',
      );
      expect(
        ThreatEvent.fromJson(
          event({'countryName': 'Arcadia'}, 'COUNTRY'),
        ).regionName,
        'Arcadia',
      );
    });
  });
}
