import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/core/platform/app_platform.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';

/// Registration and location of this installation on the backend.
///
/// The API keeps a home and a current community. The client has no separate
/// home setting: [communityId] (the community the user chose, or the one
/// travel mode detected) is sent as both, and the same keys go into
/// `POST /installations` and `PUT /location`.
class InstallationRepository {
  InstallationRepository(this._api);

  final ApiClient _api;

  Future<String> create({
    String? communityId,
    String? stateId,
    LocationMode locationMode = LocationMode.manual,
  }) async {
    final response = await _api.post<Map<String, dynamic>>(
      '/installations',
      data: {
        'platform': AppPlatform.installationPlatform,
        ..._locationPayload(
          communityId: communityId,
          stateId: stateId,
          locationMode: locationMode,
        ),
      },
    );
    final id = response.data?['id']?.toString();
    if (id == null || id.isEmpty) {
      throw StateError('Installation create response did not include id');
    }
    return id;
  }

  Future<void> updateLocation({
    required String installationId,
    String? communityId,
    String? stateId,
    LocationMode locationMode = LocationMode.manual,
  }) {
    return _api.put(
      '/location',
      data: {
        'installationId': installationId,
        ..._locationPayload(
          communityId: communityId,
          stateId: stateId,
          locationMode: locationMode,
        ),
      },
    );
  }

  /// Creates a new installation when [installationId] is missing or unknown
  /// on the server (for example after a local DB reset) and returns its id;
  /// a new installation starts with the server's default preferences.
  Future<String> saveLocation({
    String? installationId,
    String? communityId,
    String? stateId,
    LocationMode locationMode = LocationMode.manual,
  }) async {
    if (installationId == null) {
      return create(
        communityId: communityId,
        stateId: stateId,
        locationMode: locationMode,
      );
    }

    try {
      await updateLocation(
        installationId: installationId,
        communityId: communityId,
        stateId: stateId,
        locationMode: locationMode,
      );
      return installationId;
    } catch (error) {
      if (!isUnknownInstallation(error)) {
        rethrow;
      }
      return create(
        communityId: communityId,
        stateId: stateId,
        locationMode: locationMode,
      );
    }
  }

  /// Community ids are always sent (null clears them on the server); the state
  /// is only sent when known.
  Map<String, dynamic> _locationPayload({
    required String? communityId,
    required String? stateId,
    required LocationMode locationMode,
  }) {
    return {
      'homeCommunityId': communityId,
      'currentCommunityId': communityId,
      if (stateId != null) 'stateId': stateId,
      'locationMode': locationModeApiName(locationMode),
    };
  }
}

/// Whether [error] is the server's answer that it does not know the
/// installation (HTTP 404), for example after its database was reset.
bool isUnknownInstallation(Object error) =>
    error is DioException && error.response?.statusCode == 404;
