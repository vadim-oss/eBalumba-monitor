import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/features/location/domain/region_locator.dart';
import 'package:geolocator/geolocator.dart';

/// [RegionLocator] through `geolocator`.
class GeolocatorRegionLocator implements RegionLocator {
  const GeolocatorRegionLocator();

  static const _maxPreciseAccuracyMeters = 100.0;
  static const _preciseTimeLimit = Duration(seconds: 10);
  static const _approximateTimeLimit = Duration(seconds: 25);

  /// A last known position newer than this may stand in for a fresh fix.
  static const _lastKnownMaxAge = Duration(minutes: 15);

  @override
  Future<RegionPermissionState> ensurePrecisePermission() async {
    try {
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever ||
          permission == LocationPermission.unableToDetermine) {
        return RegionPermissionState.denied;
      }
      final accuracy = await Geolocator.getLocationAccuracy();
      if (accuracy == LocationAccuracyStatus.reduced) {
        return RegionPermissionState.approximateOnly;
      }
      return RegionPermissionState.precise;
    } catch (error, stack) {
      logAppError('travel_location', error, stack);
      return RegionPermissionState.denied;
    }
  }

  @override
  Future<RegionFixSample?> takeOneShot({required bool precise}) async {
    Position? position;
    if (!precise) {
      // Approximate access: a fresh cached fix is as good as a new one and
      // answers at once instead of after a slow coarse request.
      position = await _recentLastKnown();
      if (position != null) {
        return _sample(position);
      }
    }
    try {
      position = await Geolocator.getCurrentPosition(
        locationSettings: LocationSettings(
          // With approximate access Android cannot use GPS; a high-accuracy
          // request can then time out instead of returning a coarse fix.
          accuracy: precise ? LocationAccuracy.best : LocationAccuracy.medium,
          timeLimit: precise ? _preciseTimeLimit : _approximateTimeLimit,
        ),
      );
    } catch (error) {
      logAppError(
        'travel_location',
        'one-shot fix failed: ${error.runtimeType}',
      );
      position = await _recentLastKnown();
    }
    if (position == null) {
      return null;
    }
    return _sample(position);
  }

  RegionFixSample _sample(Position position) {
    return RegionFixSample(
      precise: position.accuracy <= _maxPreciseAccuracyMeters,
      latitude: position.latitude,
      longitude: position.longitude,
      accuracyMeters: position.accuracy,
    );
  }

  Future<Position?> _recentLastKnown() async {
    try {
      final last = await Geolocator.getLastKnownPosition();
      if (last == null ||
          DateTime.now().difference(last.timestamp) > _lastKnownMaxAge) {
        return null;
      }
      return last;
    } catch (error) {
      logAppError('travel_location', 'last known failed: ${error.runtimeType}');
      return null;
    }
  }
}
