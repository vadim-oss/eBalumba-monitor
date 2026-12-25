// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appTitle => 'Ebalumba';

  @override
  String get commonRetry => 'Try again';

  @override
  String get commonCancel => 'Cancel';

  @override
  String get commonSaveChanges => 'Save changes';

  @override
  String get commonContinue => 'Continue';

  @override
  String get commonSaved => 'Saved';

  @override
  String get commonNotSelected => 'Not selected';

  @override
  String get onboardingDisclaimer =>
      'Experimental hazard monitoring system. It does not replace official alerts.';

  @override
  String get homeBackHint => 'Press Back again to exit';

  @override
  String get homeRefreshTooltip => 'Refresh';

  @override
  String get homeRefreshFailed => 'Could not refresh. Please try again.';

  @override
  String get homeSettingsTooltip => 'Settings';

  @override
  String get homePreferencesLoadFailed =>
      'Could not load the notification settings. Alerts stay silent until they load.';

  @override
  String get hazardsLoadFailed => 'Could not load hazards. Please try again.';

  @override
  String get bootstrapFailed => 'Could not read the saved settings.';

  @override
  String get mapLoading => 'Loading map…';

  @override
  String get mapUpdating => 'Updating map…';

  @override
  String get mapUnavailable => 'Map data is temporarily unavailable';

  @override
  String get mapExpandTooltip => 'Expand map';

  @override
  String get mapCollapseTooltip => 'Collapse map';

  @override
  String get mapHeightLabel => 'Map height';

  @override
  String get mapResizeHint => 'Drag to change the map height';

  @override
  String get threatsEmpty => 'No active hazards';

  @override
  String get threatsNationwide => 'Nationwide';

  @override
  String get infoShortLived => 'Operational information';

  @override
  String get infoLongLived => 'Long-term information';

  @override
  String get threatTypeUnknown => 'Hazard';

  @override
  String get infoMessageFallback => 'Information message';

  @override
  String threatStatus(String status) {
    String _temp0 = intl.Intl.selectLogic(status, {
      'active': 'Active',
      'ended': 'Ended',
      'stale': 'Stale',
      'other': 'Unknown',
    });
    return '$_temp0';
  }

  @override
  String movementCourse(String direction) {
    String _temp0 = intl.Intl.selectLogic(direction, {
      'NORTH': 'north',
      'NORTH_EAST': 'north-east',
      'EAST': 'east',
      'SOUTH_EAST': 'south-east',
      'SOUTH': 'south',
      'SOUTH_WEST': 'south-west',
      'WEST': 'west',
      'NORTH_WEST': 'north-west',
      'other': 'unknown',
    });
    return 'Heading $_temp0';
  }

  @override
  String get speechLanguage => 'en-US';

  @override
  String speechAttention(String hazard) {
    return 'Attention. $hazard.';
  }

  @override
  String speechAttentionInRegion(String hazard, String region) {
    return 'Attention. $hazard in $region.';
  }

  @override
  String officialAlertLevelSpeech(String level) {
    String _temp0 = intl.Intl.selectLogic(level, {
      'YELLOW': 'yellow official alert level',
      'other': 'red official alert level',
    });
    return '$_temp0';
  }

  @override
  String get settingsTitle => 'Settings';

  @override
  String get settingsRegionTitle => 'Alert region';

  @override
  String get settingsNotificationsTitle => 'Notifications';

  @override
  String get settingsNotificationsSummary => 'Screen, voice, sound';

  @override
  String get settingsSystemNotificationsTitle => 'System notifications';

  @override
  String get settingsSystemNotificationsSummary =>
      'Show new hazards in your region as system notifications';

  @override
  String get settingsSystemNotificationsBlocked =>
      'Notifications are blocked. Allow them for Ebalumba in the system settings.';

  @override
  String get hazardChannelAlarmName => 'Urgent hazards';

  @override
  String get hazardChannelAlarmDescription =>
      'Life-threatening hazards in your region, with sound and vibration';

  @override
  String get hazardChannelAlertName => 'Hazards';

  @override
  String get hazardChannelAlertDescription =>
      'New hazards in your region, with sound';

  @override
  String get hazardChannelSilentName => 'Quiet hazards';

  @override
  String get hazardChannelSilentDescription => 'Hazards shown without sound';

  @override
  String get settingsSaveFailed => 'Could not save changes. Please try again.';

  @override
  String get settingsLoadFailed => 'Could not load settings. Please try again.';

  @override
  String get settingsStateRequired => 'Select a state first';

  @override
  String territoryWholeState(String state) {
    return '$state · Whole state';
  }

  @override
  String territoryCommunity(String state, String community) {
    return '$state · $community';
  }

  @override
  String get locationModeManual => 'Set manually';

  @override
  String get locationModeDetected => 'Detected automatically';

  @override
  String get locationModeTravelActive => 'Travel mode active';

  @override
  String get regionDetect => 'Detect my location';

  @override
  String get regionDetecting => 'Detecting location…';

  @override
  String get regionStateLabel => 'State';

  @override
  String get regionCommunityLabel => 'Community';

  @override
  String get regionWholeState => 'Whole state';

  @override
  String get regionFollowHint =>
      'In travel mode the region is detected automatically from your location.';

  @override
  String get regionFollowTitle =>
      'Change the region automatically while travelling';

  @override
  String get regionFollowSubtitle =>
      'Works only after you turn it on. Exact coordinates are never sent to the server.';

  @override
  String get regionShowMap => 'Show map';

  @override
  String get regionHideMap => 'Hide map';

  @override
  String get regionNoGeometry =>
      'Region geometry was not received. Try refreshing.';

  @override
  String regionFoundWholeState(String state) {
    return 'Found: $state, whole state';
  }

  @override
  String regionFoundCommunity(String state, String community) {
    return 'Found: $state, $community';
  }

  @override
  String get regionLoadStatesFailed =>
      'Could not load states. Please try again.';

  @override
  String get regionLoadCommunitiesFailed =>
      'Could not load communities. Please try again.';

  @override
  String get regionDetectTimeout =>
      'Could not detect your location in time. Please try again.';

  @override
  String get regionDetectNoPermission =>
      'No access to location. Allow it or choose the region manually.';

  @override
  String get regionDetectNoCoordinates =>
      'Could not get coordinates. Please try again.';

  @override
  String get regionDetectOutside =>
      'Your location is outside the supported states. Choose the region manually.';

  @override
  String get regionDetectFailed =>
      'Could not detect the region. Please try again.';

  @override
  String get regionApproximateLocation =>
      'Location is approximate: the error can be up to 10 km. Check the community.';

  @override
  String get settingsUnavailableOnDevice =>
      'These settings are not available on this device';

  @override
  String get travelTitle => 'Travel mode';

  @override
  String get travelConsent =>
      'After you save, the app periodically uses your location (precise or approximate), including when it is closed. A persistent notification is shown while the mode is on. Only the state and community are sent to the server. Your route and GPS coordinates are not stored.';

  @override
  String get travelEnable => 'Turn on';

  @override
  String get travelPaused => 'Travel mode paused';

  @override
  String get travelResume => 'Resume';

  @override
  String get travelResumeFailed => 'Could not resume travel mode';

  @override
  String get travelNeedsLocationAccess =>
      'Travel mode needs access to your location';

  @override
  String get travelApproximateLocation =>
      'Travel mode will work with approximate location: the error can be up to 10 km.';

  @override
  String get travelNeedsRegion =>
      'Could not detect the region. Choose a state manually, then turn on travel mode.';

  @override
  String get travelPendingDetection =>
      'The region will update automatically as soon as your location is detected.';

  @override
  String travelLastUpdate(String time) {
    return 'Last detection: $time';
  }

  @override
  String travelNotificationStatus(String time, String place) {
    return 'Updated at $time · $place';
  }

  @override
  String get travelResilienceTitle => 'Keep travel mode running';

  @override
  String get travelResilienceOptional => 'Optional';

  @override
  String get travelResilienceBody =>
      'Some phones stop background work to save battery. If that happens, the app shows the notification \"Travel mode stopped by the system\".\n• Turn off battery optimization for Ebalumba.\n• Xiaomi, Redmi, POCO: turn on \"Autostart\" and choose \"No restrictions\" in battery saver.\n• Huawei, Honor: \"App launch\" → manage manually.\n• Samsung: remove Ebalumba from the \"sleeping\" apps.';

  @override
  String get travelResilienceBattery => 'Battery optimization';

  @override
  String get travelResilienceAppSettings => 'App settings';

  @override
  String get regionSelectClear => 'Clear';

  @override
  String get regionSelectOpen => 'Open list';

  @override
  String get regionSelectSearch => 'Search';

  @override
  String get preferencesOfficialAlerts => 'Official alerts';

  @override
  String get preferencesRedLevel => 'Red level';

  @override
  String get preferencesYellowLevel => 'Yellow level';

  @override
  String get preferencesHazards => 'Hazards';

  @override
  String get preferencesInformation => 'Information';

  @override
  String get preferencesScreen => 'screen';

  @override
  String get preferencesVoice => 'voice';

  @override
  String get preferencesSound => 'sound';
}
