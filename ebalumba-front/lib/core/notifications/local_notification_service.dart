import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/core/notifications/hazard_sound_class.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

/// One hazard notification. [alertAgain] false updates a notification that is
/// already shown for the event without sound or heads-up.
class HazardNotification {
  const HazardNotification({
    required this.eventId,
    required this.title,
    required this.body,
    required this.soundClass,
    this.alertAgain = true,
  });

  final String eventId;
  final String title;
  final String body;
  final HazardSoundClass soundClass;
  final bool alertAgain;
}

/// Where hazard notifications go; [LocalNotificationService] in the app,
/// a recorder in tests.
abstract interface class HazardNotifier {
  /// Whether a notification can be shown now: the user wants system
  /// notifications and the system allows them. Asked before every
  /// announcement, so a permission granted or revoked later counts.
  Future<bool> isAvailable();

  Future<void> show(HazardNotification notification);

  Future<void> cancel(String eventId);
}

/// Foreground local notifications through `flutter_local_notifications`.
///
/// Android only: one channel per [HazardSoundClass] (created on [initialize]),
/// and the POST_NOTIFICATIONS permission on Android 13+. On other platforms
/// (Windows is a development target) [isAvailable] answers false and the app
/// announces hazards with its own alert sound and speech.
class LocalNotificationService implements HazardNotifier {
  LocalNotificationService({
    required this._l10n,
    required this._wanted,
    FlutterLocalNotificationsPlugin? plugin,
  }) : _plugin = plugin ?? FlutterLocalNotificationsPlugin();

  final AppLocalizations _l10n;

  /// The user's switch (see `hazardNotificationSettingProvider`), read
  /// before every notification.
  final Future<bool> Function() _wanted;
  final FlutterLocalNotificationsPlugin _plugin;
  Future<bool>? _initialization;
  bool _ready = false;
  bool _permitted = false;

  /// Small status-bar icon of hazard notifications: a monochrome drawable,
  /// kept in release builds by `res/raw/keep.xml`.
  static const smallIcon = '@drawable/ic_stat_hazard';

  static bool get platformSupported =>
      defaultTargetPlatform == TargetPlatform.android;

  /// False when the system refused notifications for the app, as last
  /// checked.
  bool get permitted => _permitted;

  @override
  Future<bool> isAvailable() async {
    if (!await _wanted() || !await initialize()) {
      return false;
    }
    return refreshPermission();
  }

  /// Reads again whether the system allows notifications for the app.
  Future<bool> refreshPermission() async {
    final android = _android;
    if (!_ready || android == null) {
      return false;
    }
    try {
      _permitted = await android.areNotificationsEnabled() ?? false;
    } catch (error, stack) {
      logAppError('notifications_permission', error, stack);
    }
    return _permitted;
  }

  /// Initializes the plugin and the channels once; later calls wait for the
  /// first one. Returns whether notifications can be shown at all.
  Future<bool> initialize() => _initialization ??= _initialize();

  Future<bool> _initialize() async {
    if (!platformSupported) {
      return false;
    }
    try {
      await _plugin.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings(smallIcon),
        ),
      );
      final android = _android;
      if (android == null) {
        return false;
      }
      for (final soundClass in HazardSoundClass.values) {
        await android.createNotificationChannel(_channel(soundClass));
      }
      _permitted = await android.areNotificationsEnabled() ?? false;
      _ready = true;
    } catch (error, stack) {
      logAppError('notifications_init', error, stack);
      _ready = false;
    }
    return _ready;
  }

  /// Asks for the Android 13+ notification permission (the system shows its
  /// dialog only while the user has not decided). Returns [permitted]. The
  /// one place the app requests POST_NOTIFICATIONS, also for the travel-mode
  /// notification.
  Future<bool> requestPermission() async {
    if (!await initialize()) {
      return false;
    }
    final android = _android;
    if (android == null) {
      return false;
    }
    try {
      _permitted =
          await android.requestNotificationsPermission() ??
          await android.areNotificationsEnabled() ??
          false;
    } catch (error, stack) {
      logAppError('notifications_permission', error, stack);
    }
    return _permitted;
  }

  @override
  Future<void> show(HazardNotification notification) async {
    if (!_ready || !_permitted || !await _wanted()) {
      return;
    }
    final soundClass = notification.soundClass;
    await _plugin.show(
      hazardNotificationId(notification.eventId),
      notification.title,
      notification.body.isEmpty ? null : notification.body,
      NotificationDetails(
        android: AndroidNotificationDetails(
          soundClass.channelId,
          _channelName(soundClass),
          channelDescription: _channelDescription(soundClass),
          importance: _importance(soundClass),
          priority: _priority(soundClass),
          playSound: soundClass.audible,
          enableVibration: soundClass.audible,
          onlyAlertOnce: !notification.alertAgain,
          category: AndroidNotificationCategory.event,
        ),
      ),
    );
  }

  @override
  Future<void> cancel(String eventId) async {
    if (!_ready) {
      return;
    }
    await _plugin.cancel(hazardNotificationId(eventId));
  }

  AndroidFlutterLocalNotificationsPlugin? get _android => _plugin
      .resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin
      >();

  AndroidNotificationChannel _channel(HazardSoundClass soundClass) {
    return AndroidNotificationChannel(
      soundClass.channelId,
      _channelName(soundClass),
      description: _channelDescription(soundClass),
      importance: _importance(soundClass),
      playSound: soundClass.audible,
      enableVibration: soundClass.audible,
    );
  }

  String _channelName(HazardSoundClass soundClass) {
    switch (soundClass) {
      case HazardSoundClass.alarm:
        return _l10n.hazardChannelAlarmName;
      case HazardSoundClass.alert:
        return _l10n.hazardChannelAlertName;
      case HazardSoundClass.silent:
        return _l10n.hazardChannelSilentName;
    }
  }

  String _channelDescription(HazardSoundClass soundClass) {
    switch (soundClass) {
      case HazardSoundClass.alarm:
        return _l10n.hazardChannelAlarmDescription;
      case HazardSoundClass.alert:
        return _l10n.hazardChannelAlertDescription;
      case HazardSoundClass.silent:
        return _l10n.hazardChannelSilentDescription;
    }
  }

  static Importance _importance(HazardSoundClass soundClass) {
    switch (soundClass) {
      case HazardSoundClass.alarm:
        return Importance.max;
      case HazardSoundClass.alert:
        return Importance.high;
      case HazardSoundClass.silent:
        return Importance.low;
    }
  }

  static Priority _priority(HazardSoundClass soundClass) {
    switch (soundClass) {
      case HazardSoundClass.alarm:
        return Priority.max;
      case HazardSoundClass.alert:
        return Priority.high;
      case HazardSoundClass.silent:
        return Priority.low;
    }
  }
}

/// Stable notification id of an event (FNV-1a over the id, 31 bits), so a
/// later version of the event replaces its notification.
int hazardNotificationId(String eventId) {
  var hash = 0x811c9dc5;
  for (final unit in eventId.codeUnits) {
    hash ^= unit;
    hash = (hash * 0x01000193) & 0xffffffff;
  }
  return hash & 0x7fffffff;
}
