import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/installation/data/installation_repository.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/recording_api_client.dart';

void main() {
  test('create and update send the same location keys', () async {
    final api = RecordingApiClient();
    final repository = InstallationRepository(api);

    final id = await repository.saveLocation(
      stateId: 'lakeshire',
      communityId: 'city',
      locationMode: LocationMode.manual,
    );
    await repository.saveLocation(
      installationId: id,
      stateId: 'lakeshire',
      locationMode: LocationMode.followLocation,
    );

    final created = api.bodies['/installations']! as Map<String, dynamic>;
    final updated = api.bodies['/location']! as Map<String, dynamic>;
    expect(id, 'install-1');
    expect(created['platform'], isNotEmpty);
    expect(updated['installationId'], 'install-1');
    const locationKeys = {
      'homeCommunityId',
      'currentCommunityId',
      'stateId',
      'locationMode',
    };
    expect(created.keys.toSet(), {'platform', ...locationKeys});
    expect(updated.keys.toSet(), {'installationId', ...locationKeys});
    expect(created['homeCommunityId'], 'city');
    expect(created['currentCommunityId'], 'city');
    expect(updated['homeCommunityId'], isNull);
    expect(updated['currentCommunityId'], isNull);
    expect(updated['locationMode'], 'FOLLOW_LOCATION');
  });

  test(
    'a location save for an unknown installation creates a new one',
    () async {
      final api = _UnknownInstallationApi();
      final repository = InstallationRepository(api);

      final id = await repository.saveLocation(
        installationId: 'install-gone',
        stateId: 'lakeshire',
        communityId: 'city',
        locationMode: LocationMode.followLocation,
      );

      expect(id, 'install-1');
      expect(api.locationPuts, 1);
      final created = api.bodies['/installations']! as Map<String, dynamic>;
      expect(created['stateId'], 'lakeshire');
      expect(created['currentCommunityId'], 'city');
      expect(created['locationMode'], 'FOLLOW_LOCATION');
    },
  );

  test(
    'other location save failures are not answered by creating one',
    () async {
      final api = _UnknownInstallationApi(statusCode: 500);
      final repository = InstallationRepository(api);

      await expectLater(
        repository.saveLocation(
          installationId: 'install-1',
          stateId: 'lakeshire',
        ),
        throwsA(isA<DioException>()),
      );
      expect(api.bodies.containsKey('/installations'), isFalse);
    },
  );

  test('only a 404 marks an unknown installation', () {
    DioException withStatus(int? status) => DioException(
      requestOptions: RequestOptions(path: '/preferences'),
      response: status == null
          ? null
          : Response<void>(
              requestOptions: RequestOptions(path: '/preferences'),
              statusCode: status,
            ),
    );
    expect(isUnknownInstallation(withStatus(404)), isTrue);
    expect(isUnknownInstallation(withStatus(500)), isFalse);
    expect(isUnknownInstallation(withStatus(null)), isFalse);
    expect(isUnknownInstallation(StateError('404')), isFalse);
  });
}

/// `PUT /location` fails with [statusCode].
class _UnknownInstallationApi extends RecordingApiClient {
  _UnknownInstallationApi({this.statusCode = 404});

  final int statusCode;
  var locationPuts = 0;

  @override
  Future<Response<T>> put<T>(String path, {Object? data}) async {
    if (path == '/location') {
      locationPuts += 1;
      throw DioException(
        requestOptions: RequestOptions(path: path),
        response: Response<void>(
          requestOptions: RequestOptions(path: path),
          statusCode: statusCode,
        ),
        type: DioExceptionType.badResponse,
      );
    }
    return super.put<T>(path, data: data);
  }
}
