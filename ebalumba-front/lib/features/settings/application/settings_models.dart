import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';

/// Why a settings action was refused; shown through [settingsErrorText].
enum SettingsFailure { saveFailed, stateRequired }

class SettingsActionException implements Exception {
  const SettingsActionException(this.failure);

  final SettingsFailure failure;

  @override
  String toString() => 'SettingsActionException(${failure.name})';
}

/// User-facing text for [error]: the reason of a [SettingsActionException],
/// otherwise [fallback] (by default the generic save failure).
String settingsErrorText(
  AppLocalizations l10n,
  Object error, {
  String? fallback,
}) {
  if (error is SettingsActionException) {
    switch (error.failure) {
      case SettingsFailure.saveFailed:
        return l10n.settingsSaveFailed;
      case SettingsFailure.stateRequired:
        return l10n.settingsStateRequired;
    }
  }
  return fallback ?? l10n.settingsSaveFailed;
}

/// Saved territory and location mode for the settings overview; formatted
/// for display by [territoryLabel] and [locationModeLabel].
class SettingsSummary {
  const SettingsSummary({
    required this.locationMode,
    this.stateName,
    this.communityName,
  });

  /// Null when no state is saved.
  final String? stateName;

  /// Null when the whole state is selected.
  final String? communityName;
  final LocationMode locationMode;
}

String territoryLabel(
  AppLocalizations l10n, {
  required String? stateName,
  required String? communityName,
}) {
  if (stateName == null) {
    return l10n.commonNotSelected;
  }
  if (communityName == null) {
    return l10n.territoryWholeState(stateName);
  }
  return l10n.territoryCommunity(stateName, communityName);
}

String locationModeLabel(AppLocalizations l10n, LocationMode mode) {
  switch (mode) {
    case LocationMode.manual:
      return l10n.locationModeManual;
    case LocationMode.detectOnRequest:
      return l10n.locationModeDetected;
    case LocationMode.followLocation:
      return l10n.locationModeTravelActive;
  }
}

AdminRegion? findRegionById(List<AdminRegion> items, String? id) {
  if (id == null) {
    return null;
  }
  for (final item in items) {
    if (item.id == id) {
      return item;
    }
  }
  return null;
}

class LocationPersistRequest {
  const LocationPersistRequest({
    required this.stateId,
    required this.locationMode,
    this.communityId,
    this.preferences,
    this.replacePreferences = false,
  });

  final String stateId;
  final String? communityId;
  final LocationMode locationMode;
  final NotificationPreferences? preferences;
  final bool replacePreferences;
}
