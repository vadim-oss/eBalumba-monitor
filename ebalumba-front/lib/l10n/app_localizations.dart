import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_en.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'l10n/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[Locale('en')];

  /// Application name shown in the window title and app bars.
  ///
  /// In en, this message translates to:
  /// **'Ebalumba'**
  String get appTitle;

  /// No description provided for @commonRetry.
  ///
  /// In en, this message translates to:
  /// **'Try again'**
  String get commonRetry;

  /// No description provided for @commonCancel.
  ///
  /// In en, this message translates to:
  /// **'Cancel'**
  String get commonCancel;

  /// No description provided for @commonSaveChanges.
  ///
  /// In en, this message translates to:
  /// **'Save changes'**
  String get commonSaveChanges;

  /// No description provided for @commonContinue.
  ///
  /// In en, this message translates to:
  /// **'Continue'**
  String get commonContinue;

  /// No description provided for @commonSaved.
  ///
  /// In en, this message translates to:
  /// **'Saved'**
  String get commonSaved;

  /// No description provided for @commonNotSelected.
  ///
  /// In en, this message translates to:
  /// **'Not selected'**
  String get commonNotSelected;

  /// No description provided for @onboardingDisclaimer.
  ///
  /// In en, this message translates to:
  /// **'Experimental hazard monitoring system. It does not replace official alerts.'**
  String get onboardingDisclaimer;

  /// No description provided for @homeBackHint.
  ///
  /// In en, this message translates to:
  /// **'Press Back again to exit'**
  String get homeBackHint;

  /// No description provided for @homeRefreshTooltip.
  ///
  /// In en, this message translates to:
  /// **'Refresh'**
  String get homeRefreshTooltip;

  /// No description provided for @homeRefreshFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not refresh. Please try again.'**
  String get homeRefreshFailed;

  /// No description provided for @homeSettingsTooltip.
  ///
  /// In en, this message translates to:
  /// **'Settings'**
  String get homeSettingsTooltip;

  /// Shown above the home screen content while the notification settings could not be loaded; a Try again button follows.
  ///
  /// In en, this message translates to:
  /// **'Could not load the notification settings. Alerts stay silent until they load.'**
  String get homePreferencesLoadFailed;

  /// No description provided for @hazardsLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not load hazards. Please try again.'**
  String get hazardsLoadFailed;

  /// Shown on the start screen when the stored settings cannot be read; a Try again button follows.
  ///
  /// In en, this message translates to:
  /// **'Could not read the saved settings.'**
  String get bootstrapFailed;

  /// No description provided for @mapLoading.
  ///
  /// In en, this message translates to:
  /// **'Loading map…'**
  String get mapLoading;

  /// No description provided for @mapUpdating.
  ///
  /// In en, this message translates to:
  /// **'Updating map…'**
  String get mapUpdating;

  /// No description provided for @mapUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Map data is temporarily unavailable'**
  String get mapUnavailable;

  /// No description provided for @mapExpandTooltip.
  ///
  /// In en, this message translates to:
  /// **'Expand map'**
  String get mapExpandTooltip;

  /// No description provided for @mapCollapseTooltip.
  ///
  /// In en, this message translates to:
  /// **'Collapse map'**
  String get mapCollapseTooltip;

  /// No description provided for @mapHeightLabel.
  ///
  /// In en, this message translates to:
  /// **'Map height'**
  String get mapHeightLabel;

  /// No description provided for @mapResizeHint.
  ///
  /// In en, this message translates to:
  /// **'Drag to change the map height'**
  String get mapResizeHint;

  /// No description provided for @threatsEmpty.
  ///
  /// In en, this message translates to:
  /// **'No active hazards'**
  String get threatsEmpty;

  /// No description provided for @threatsNationwide.
  ///
  /// In en, this message translates to:
  /// **'Nationwide'**
  String get threatsNationwide;

  /// No description provided for @infoShortLived.
  ///
  /// In en, this message translates to:
  /// **'Operational information'**
  String get infoShortLived;

  /// No description provided for @infoLongLived.
  ///
  /// In en, this message translates to:
  /// **'Long-term information'**
  String get infoLongLived;

  /// Name of a hazard type that the hazard-type catalogue does not list (or before it is loaded).
  ///
  /// In en, this message translates to:
  /// **'Hazard'**
  String get threatTypeUnknown;

  /// Title and speech text of an information event that has neither a summary nor item labels.
  ///
  /// In en, this message translates to:
  /// **'Information message'**
  String get infoMessageFallback;

  /// Lifecycle status of a hazard event in the marker details.
  ///
  /// In en, this message translates to:
  /// **'{status, select, active{Active} ended{Ended} stale{Stale} other{Unknown}}'**
  String threatStatus(String status);

  /// Movement direction of a hazard; direction is the API name of the direction.
  ///
  /// In en, this message translates to:
  /// **'Heading {direction, select, NORTH{north} NORTH_EAST{north-east} EAST{east} SOUTH_EAST{south-east} SOUTH{south} SOUTH_WEST{south-west} WEST{west} NORTH_WEST{north-west} other{unknown}}'**
  String movementCourse(String direction);

  /// Text-to-speech language tag matching the language of the speech phrases.
  ///
  /// In en, this message translates to:
  /// **'en-US'**
  String get speechLanguage;

  /// Spoken announcement without a region.
  ///
  /// In en, this message translates to:
  /// **'Attention. {hazard}.'**
  String speechAttention(String hazard);

  /// Spoken announcement of a hazard in a region.
  ///
  /// In en, this message translates to:
  /// **'Attention. {hazard} in {region}.'**
  String speechAttentionInRegion(String hazard, String region);

  /// Spoken name of a new official alert level (RED or YELLOW).
  ///
  /// In en, this message translates to:
  /// **'{level, select, YELLOW{yellow official alert level} other{red official alert level}}'**
  String officialAlertLevelSpeech(String level);

  /// No description provided for @settingsTitle.
  ///
  /// In en, this message translates to:
  /// **'Settings'**
  String get settingsTitle;

  /// No description provided for @settingsRegionTitle.
  ///
  /// In en, this message translates to:
  /// **'Alert region'**
  String get settingsRegionTitle;

  /// No description provided for @settingsNotificationsTitle.
  ///
  /// In en, this message translates to:
  /// **'Notifications'**
  String get settingsNotificationsTitle;

  /// No description provided for @settingsNotificationsSummary.
  ///
  /// In en, this message translates to:
  /// **'Screen, voice, sound'**
  String get settingsNotificationsSummary;

  /// No description provided for @settingsSystemNotificationsTitle.
  ///
  /// In en, this message translates to:
  /// **'System notifications'**
  String get settingsSystemNotificationsTitle;

  /// No description provided for @settingsSystemNotificationsSummary.
  ///
  /// In en, this message translates to:
  /// **'Show new hazards in your region as system notifications'**
  String get settingsSystemNotificationsSummary;

  /// No description provided for @settingsSystemNotificationsBlocked.
  ///
  /// In en, this message translates to:
  /// **'Notifications are blocked. Allow them for Ebalumba in the system settings.'**
  String get settingsSystemNotificationsBlocked;

  /// No description provided for @hazardChannelAlarmName.
  ///
  /// In en, this message translates to:
  /// **'Urgent hazards'**
  String get hazardChannelAlarmName;

  /// No description provided for @hazardChannelAlarmDescription.
  ///
  /// In en, this message translates to:
  /// **'Life-threatening hazards in your region, with sound and vibration'**
  String get hazardChannelAlarmDescription;

  /// No description provided for @hazardChannelAlertName.
  ///
  /// In en, this message translates to:
  /// **'Hazards'**
  String get hazardChannelAlertName;

  /// No description provided for @hazardChannelAlertDescription.
  ///
  /// In en, this message translates to:
  /// **'New hazards in your region, with sound'**
  String get hazardChannelAlertDescription;

  /// No description provided for @hazardChannelSilentName.
  ///
  /// In en, this message translates to:
  /// **'Quiet hazards'**
  String get hazardChannelSilentName;

  /// No description provided for @hazardChannelSilentDescription.
  ///
  /// In en, this message translates to:
  /// **'Hazards shown without sound'**
  String get hazardChannelSilentDescription;

  /// No description provided for @settingsSaveFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not save changes. Please try again.'**
  String get settingsSaveFailed;

  /// No description provided for @settingsLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not load settings. Please try again.'**
  String get settingsLoadFailed;

  /// No description provided for @settingsStateRequired.
  ///
  /// In en, this message translates to:
  /// **'Select a state first'**
  String get settingsStateRequired;

  /// No description provided for @territoryWholeState.
  ///
  /// In en, this message translates to:
  /// **'{state} · Whole state'**
  String territoryWholeState(String state);

  /// No description provided for @territoryCommunity.
  ///
  /// In en, this message translates to:
  /// **'{state} · {community}'**
  String territoryCommunity(String state, String community);

  /// No description provided for @locationModeManual.
  ///
  /// In en, this message translates to:
  /// **'Set manually'**
  String get locationModeManual;

  /// No description provided for @locationModeDetected.
  ///
  /// In en, this message translates to:
  /// **'Detected automatically'**
  String get locationModeDetected;

  /// No description provided for @locationModeTravelActive.
  ///
  /// In en, this message translates to:
  /// **'Travel mode active'**
  String get locationModeTravelActive;

  /// No description provided for @regionDetect.
  ///
  /// In en, this message translates to:
  /// **'Detect my location'**
  String get regionDetect;

  /// No description provided for @regionDetecting.
  ///
  /// In en, this message translates to:
  /// **'Detecting location…'**
  String get regionDetecting;

  /// No description provided for @regionStateLabel.
  ///
  /// In en, this message translates to:
  /// **'State'**
  String get regionStateLabel;

  /// No description provided for @regionCommunityLabel.
  ///
  /// In en, this message translates to:
  /// **'Community'**
  String get regionCommunityLabel;

  /// No description provided for @regionWholeState.
  ///
  /// In en, this message translates to:
  /// **'Whole state'**
  String get regionWholeState;

  /// No description provided for @regionFollowHint.
  ///
  /// In en, this message translates to:
  /// **'In travel mode the region is detected automatically from your location.'**
  String get regionFollowHint;

  /// No description provided for @regionFollowTitle.
  ///
  /// In en, this message translates to:
  /// **'Change the region automatically while travelling'**
  String get regionFollowTitle;

  /// No description provided for @regionFollowSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Works only after you turn it on. Exact coordinates are never sent to the server.'**
  String get regionFollowSubtitle;

  /// No description provided for @regionShowMap.
  ///
  /// In en, this message translates to:
  /// **'Show map'**
  String get regionShowMap;

  /// No description provided for @regionHideMap.
  ///
  /// In en, this message translates to:
  /// **'Hide map'**
  String get regionHideMap;

  /// No description provided for @regionNoGeometry.
  ///
  /// In en, this message translates to:
  /// **'Region geometry was not received. Try refreshing.'**
  String get regionNoGeometry;

  /// No description provided for @regionFoundWholeState.
  ///
  /// In en, this message translates to:
  /// **'Found: {state}, whole state'**
  String regionFoundWholeState(String state);

  /// No description provided for @regionFoundCommunity.
  ///
  /// In en, this message translates to:
  /// **'Found: {state}, {community}'**
  String regionFoundCommunity(String state, String community);

  /// No description provided for @regionLoadStatesFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not load states. Please try again.'**
  String get regionLoadStatesFailed;

  /// No description provided for @regionLoadCommunitiesFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not load communities. Please try again.'**
  String get regionLoadCommunitiesFailed;

  /// No description provided for @regionDetectTimeout.
  ///
  /// In en, this message translates to:
  /// **'Could not detect your location in time. Please try again.'**
  String get regionDetectTimeout;

  /// No description provided for @regionDetectNoPermission.
  ///
  /// In en, this message translates to:
  /// **'No access to location. Allow it or choose the region manually.'**
  String get regionDetectNoPermission;

  /// No description provided for @regionDetectNoCoordinates.
  ///
  /// In en, this message translates to:
  /// **'Could not get coordinates. Please try again.'**
  String get regionDetectNoCoordinates;

  /// No description provided for @regionDetectOutside.
  ///
  /// In en, this message translates to:
  /// **'Your location is outside the supported states. Choose the region manually.'**
  String get regionDetectOutside;

  /// No description provided for @regionDetectFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not detect the region. Please try again.'**
  String get regionDetectFailed;

  /// No description provided for @regionApproximateLocation.
  ///
  /// In en, this message translates to:
  /// **'Location is approximate: the error can be up to 10 km. Check the community.'**
  String get regionApproximateLocation;

  /// No description provided for @settingsUnavailableOnDevice.
  ///
  /// In en, this message translates to:
  /// **'These settings are not available on this device'**
  String get settingsUnavailableOnDevice;

  /// No description provided for @travelTitle.
  ///
  /// In en, this message translates to:
  /// **'Travel mode'**
  String get travelTitle;

  /// No description provided for @travelConsent.
  ///
  /// In en, this message translates to:
  /// **'After you save, the app periodically uses your location (precise or approximate), including when it is closed. A persistent notification is shown while the mode is on. Only the state and community are sent to the server. Your route and GPS coordinates are not stored.'**
  String get travelConsent;

  /// No description provided for @travelEnable.
  ///
  /// In en, this message translates to:
  /// **'Turn on'**
  String get travelEnable;

  /// No description provided for @travelPaused.
  ///
  /// In en, this message translates to:
  /// **'Travel mode paused'**
  String get travelPaused;

  /// No description provided for @travelResume.
  ///
  /// In en, this message translates to:
  /// **'Resume'**
  String get travelResume;

  /// No description provided for @travelResumeFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not resume travel mode'**
  String get travelResumeFailed;

  /// No description provided for @travelNeedsLocationAccess.
  ///
  /// In en, this message translates to:
  /// **'Travel mode needs access to your location'**
  String get travelNeedsLocationAccess;

  /// No description provided for @travelApproximateLocation.
  ///
  /// In en, this message translates to:
  /// **'Travel mode will work with approximate location: the error can be up to 10 km.'**
  String get travelApproximateLocation;

  /// No description provided for @travelNeedsRegion.
  ///
  /// In en, this message translates to:
  /// **'Could not detect the region. Choose a state manually, then turn on travel mode.'**
  String get travelNeedsRegion;

  /// No description provided for @travelPendingDetection.
  ///
  /// In en, this message translates to:
  /// **'The region will update automatically as soon as your location is detected.'**
  String get travelPendingDetection;

  /// No description provided for @travelLastUpdate.
  ///
  /// In en, this message translates to:
  /// **'Last detection: {time}'**
  String travelLastUpdate(String time);

  /// Text of the persistent travel-mode notification after a location fix.
  ///
  /// In en, this message translates to:
  /// **'Updated at {time} · {place}'**
  String travelNotificationStatus(String time, String place);

  /// No description provided for @travelResilienceTitle.
  ///
  /// In en, this message translates to:
  /// **'Keep travel mode running'**
  String get travelResilienceTitle;

  /// No description provided for @travelResilienceOptional.
  ///
  /// In en, this message translates to:
  /// **'Optional'**
  String get travelResilienceOptional;

  /// No description provided for @travelResilienceBody.
  ///
  /// In en, this message translates to:
  /// **'Some phones stop background work to save battery. If that happens, the app shows the notification \"Travel mode stopped by the system\".\n• Turn off battery optimization for Ebalumba.\n• Xiaomi, Redmi, POCO: turn on \"Autostart\" and choose \"No restrictions\" in battery saver.\n• Huawei, Honor: \"App launch\" → manage manually.\n• Samsung: remove Ebalumba from the \"sleeping\" apps.'**
  String get travelResilienceBody;

  /// No description provided for @travelResilienceBattery.
  ///
  /// In en, this message translates to:
  /// **'Battery optimization'**
  String get travelResilienceBattery;

  /// No description provided for @travelResilienceAppSettings.
  ///
  /// In en, this message translates to:
  /// **'App settings'**
  String get travelResilienceAppSettings;

  /// No description provided for @regionSelectClear.
  ///
  /// In en, this message translates to:
  /// **'Clear'**
  String get regionSelectClear;

  /// No description provided for @regionSelectOpen.
  ///
  /// In en, this message translates to:
  /// **'Open list'**
  String get regionSelectOpen;

  /// No description provided for @regionSelectSearch.
  ///
  /// In en, this message translates to:
  /// **'Search'**
  String get regionSelectSearch;

  /// No description provided for @preferencesOfficialAlerts.
  ///
  /// In en, this message translates to:
  /// **'Official alerts'**
  String get preferencesOfficialAlerts;

  /// No description provided for @preferencesRedLevel.
  ///
  /// In en, this message translates to:
  /// **'Red level'**
  String get preferencesRedLevel;

  /// No description provided for @preferencesYellowLevel.
  ///
  /// In en, this message translates to:
  /// **'Yellow level'**
  String get preferencesYellowLevel;

  /// No description provided for @preferencesHazards.
  ///
  /// In en, this message translates to:
  /// **'Hazards'**
  String get preferencesHazards;

  /// No description provided for @preferencesInformation.
  ///
  /// In en, this message translates to:
  /// **'Information'**
  String get preferencesInformation;

  /// No description provided for @preferencesScreen.
  ///
  /// In en, this message translates to:
  /// **'screen'**
  String get preferencesScreen;

  /// No description provided for @preferencesVoice.
  ///
  /// In en, this message translates to:
  /// **'voice'**
  String get preferencesVoice;

  /// No description provided for @preferencesSound.
  ///
  /// In en, this message translates to:
  /// **'sound'**
  String get preferencesSound;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['en'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'en':
      return AppLocalizationsEn();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}
