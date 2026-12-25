import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/notifications/local_notification_service.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The device switch for hazard system notifications.
class HazardNotificationSetting {
  const HazardNotificationSetting({
    required this.supported,
    required this.enabled,
    required this.blocked,
  });

  /// System notifications exist on this platform (Android only; Windows
  /// announces with sound and voice instead).
  final bool supported;

  /// The user wants them (stored on the device, on by default).
  final bool enabled;

  /// Wanted, but the system does not allow the app to post them.
  final bool blocked;
}

final hazardNotificationSettingProvider =
    AsyncNotifierProvider<
      HazardNotificationSettingNotifier,
      HazardNotificationSetting
    >(HazardNotificationSettingNotifier.new);

class HazardNotificationSettingNotifier
    extends AsyncNotifier<HazardNotificationSetting> {
  LocalNotificationService get _service =>
      ref.read(localNotificationServiceProvider);

  @override
  Future<HazardNotificationSetting> build() async {
    final enabled = await ref
        .read(settingsStoreProvider)
        .readHazardNotificationsEnabled();
    if (!LocalNotificationService.platformSupported) {
      return HazardNotificationSetting(
        supported: false,
        enabled: enabled,
        blocked: false,
      );
    }
    await _service.initialize();
    await _service.refreshPermission();
    return _current(enabled);
  }

  /// Home screen start: when the user wants notifications, asks the system
  /// for the permission (Android shows its dialog only while undecided).
  Future<void> prepare() async {
    try {
      final setting = await future;
      if (!setting.supported || !setting.enabled) {
        return;
      }
      await _service.requestPermission();
      state = AsyncData(_current(true));
    } catch (error, stack) {
      logAppError('hazard_notifications_prepare', error, stack);
    }
  }

  Future<void> setEnabled(bool enabled) async {
    await ref
        .read(settingsStoreProvider)
        .saveHazardNotificationsEnabled(enabled);
    if (enabled && LocalNotificationService.platformSupported) {
      await _service.requestPermission();
    }
    state = AsyncData(_current(enabled));
  }

  HazardNotificationSetting _current(bool enabled) {
    final supported = LocalNotificationService.platformSupported;
    return HazardNotificationSetting(
      supported: supported,
      enabled: enabled,
      blocked: supported && enabled && !_service.permitted,
    );
  }
}
