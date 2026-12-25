/// Location access the app holds.
enum RegionPermissionState { unknown, denied, approximateOnly, precise }

/// One location fix, used only for the local region lookup and never kept.
class RegionFixSample {
  const RegionFixSample({
    required this.precise,
    required this.latitude,
    required this.longitude,
    required this.accuracyMeters,
  });

  final bool precise;
  final double latitude;
  final double longitude;
  final double accuracyMeters;
}

/// One-shot location for detecting the user's region on request.
abstract interface class RegionLocator {
  /// Asks for location access when undecided and reports what was granted.
  Future<RegionPermissionState> ensurePrecisePermission();

  /// One fix for the region screen. [precise] follows the granted
  /// permission: approximate access uses a balanced request and waits longer.
  Future<RegionFixSample?> takeOneShot({required bool precise});
}
