import 'package:flutter/foundation.dart';

/// Desktop default. The IPv4 loopback is used instead of `localhost`
/// because `localhost` may resolve to `::1` first, and Docker Desktop's IPv6
/// port forward does not reliably reach the backend container.
const desktopApiBaseUrl = 'http://127.0.0.1:4100/api/v1';

/// Android emulator default: `10.0.2.2` is the emulator's alias for the host
/// machine's loopback.
const androidEmulatorApiBaseUrl = 'http://10.0.2.2:4100/api/v1';

/// Thrown at startup by a release build made without
/// `--dart-define=API_BASE_URL=...`.
class MissingApiBaseUrlError extends StateError {
  MissingApiBaseUrlError()
    : super(
        'API_BASE_URL is not set. A release build must be made with '
        '--dart-define=API_BASE_URL=https://<host>/api/v1; the development '
        'defaults (emulator and loopback addresses) are used only in debug '
        'and profile builds.',
      );
}

class AppConfig {
  const AppConfig({required this.apiBaseUrl});

  final String apiBaseUrl;

  /// `--dart-define=API_BASE_URL=...` wins (a physical device needs the
  /// host's LAN address); otherwise the platform default. A release build
  /// without it throws [MissingApiBaseUrlError].
  static AppConfig get current => resolve(
    envUrl: const String.fromEnvironment('API_BASE_URL'),
    release: kReleaseMode,
    platform: defaultTargetPlatform,
  );

  /// Throws [MissingApiBaseUrlError] in a release build without
  /// `API_BASE_URL`; `main` calls it before the first frame.
  static void ensureConfigured() => current;

  static AppConfig resolve({
    required String envUrl,
    required bool release,
    required TargetPlatform platform,
  }) {
    if (envUrl.isNotEmpty) {
      return AppConfig(apiBaseUrl: envUrl);
    }
    if (release) {
      throw MissingApiBaseUrlError();
    }
    if (platform == TargetPlatform.android) {
      return const AppConfig(apiBaseUrl: androidEmulatorApiBaseUrl);
    }
    return const AppConfig(apiBaseUrl: desktopApiBaseUrl);
  }
}
