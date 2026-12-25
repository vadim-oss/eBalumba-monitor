/// System screens and permissions that keep travel mode working.
abstract interface class DeviceSettings {
  /// Opens the system battery optimization list. Returns false when the
  /// platform has no such screen.
  Future<bool> openBatterySettings();

  /// Opens the app's system settings. Returns false when that fails.
  Future<bool> openAppSettings();

  /// Asks for the notification permission (Android 13+) so the travel-mode
  /// notification and the "stopped by the system" alert are visible.
  /// Completes once the user answered the system dialog.
  Future<void> requestNotificationPermission();
}
