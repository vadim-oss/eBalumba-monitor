import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/features/location/data/travel_service_channel.dart';
import 'package:ebalumba_front/features/location/domain/device_settings.dart';
import 'package:geolocator/geolocator.dart';

/// [DeviceSettings] through the travel channel, `geolocator` and the
/// notification plugin.
class PlatformDeviceSettings implements DeviceSettings {
  PlatformDeviceSettings({
    required this._requestNotifications,
    bool? androidBackground,
  }) : _androidBackground = androidBackground ?? travelServiceSupported;

  /// The app's one POST_NOTIFICATIONS request (the notification plugin).
  final Future<bool> Function() _requestNotifications;
  final bool _androidBackground;

  @override
  Future<bool> openBatterySettings() async {
    if (!_androidBackground) {
      return false;
    }
    try {
      return await travelLocationChannel.invokeMethod<bool>(
            'openBatterySettings',
          ) ??
          false;
    } catch (error, stack) {
      logAppError('travel_location', error, stack);
      return false;
    }
  }

  @override
  Future<bool> openAppSettings() async {
    try {
      return await Geolocator.openAppSettings();
    } catch (error, stack) {
      logAppError('travel_location', error, stack);
      return false;
    }
  }

  @override
  Future<void> requestNotificationPermission() async {
    if (!_androidBackground) {
      return;
    }
    try {
      await _requestNotifications();
    } catch (error) {
      logAppError(
        'travel_location',
        'notification permission: ${error.runtimeType}',
      );
    }
  }
}
