/// How the saved region is chosen.
enum LocationMode { manual, detectOnRequest, followLocation }

String locationModeApiName(LocationMode mode) {
  switch (mode) {
    case LocationMode.detectOnRequest:
      return 'DETECT_ON_REQUEST';
    case LocationMode.followLocation:
      return 'FOLLOW_LOCATION';
    case LocationMode.manual:
      return 'MANUAL';
  }
}

LocationMode locationModeFromString(String? value) {
  switch (value) {
    case 'DETECT_ON_REQUEST':
      return LocationMode.detectOnRequest;
    case 'FOLLOW_LOCATION':
      return LocationMode.followLocation;
    default:
      return LocationMode.manual;
  }
}

/// The notification region stored on the device: a state, optionally one of
/// its communities, and how it was chosen.
class SavedRegion {
  const SavedRegion({
    this.stateId,
    this.communityId,
    this.locationMode = LocationMode.manual,
  });

  /// Null before a state was ever chosen.
  final String? stateId;

  /// Null when the whole state is selected.
  final String? communityId;
  final LocationMode locationMode;

  @override
  bool operator ==(Object other) =>
      other is SavedRegion &&
      other.stateId == stateId &&
      other.communityId == communityId &&
      other.locationMode == locationMode;

  @override
  int get hashCode => Object.hash(stateId, communityId, locationMode);

  @override
  String toString() =>
      'SavedRegion($stateId, $communityId, ${locationMode.name})';
}
