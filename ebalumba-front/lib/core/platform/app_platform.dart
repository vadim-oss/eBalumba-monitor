import 'package:flutter/foundation.dart';

class AppPlatform {
  const AppPlatform._();

  /// Value of `Installation.platform` sent at registration. The app is built
  /// for Android and Windows, the two values the backend accepts.
  static String get installationPlatform {
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'ANDROID';
      case TargetPlatform.windows:
        return 'WINDOWS';
      default:
        throw UnsupportedError(
          'No installation platform for $defaultTargetPlatform',
        );
    }
  }
}
