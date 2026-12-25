import 'package:ebalumba_front/core/config/app_config.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('AppConfig uses the IPv4 loopback on Windows desktop', () {
    debugDefaultTargetPlatformOverride = TargetPlatform.windows;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);

    expect(AppConfig.current.apiBaseUrl, 'http://127.0.0.1:4100/api/v1');
  });

  test('AppConfig uses emulator host on Android', () {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);

    expect(AppConfig.current.apiBaseUrl, 'http://10.0.2.2:4100/api/v1');
  });

  test('API_BASE_URL wins over the platform default', () {
    final config = AppConfig.resolve(
      envUrl: 'https://api.example.test/api/v1',
      release: true,
      platform: TargetPlatform.android,
    );

    expect(config.apiBaseUrl, 'https://api.example.test/api/v1');
  });

  test('a release build without API_BASE_URL fails instead of a default', () {
    for (final platform in [TargetPlatform.android, TargetPlatform.windows]) {
      expect(
        () => AppConfig.resolve(envUrl: '', release: true, platform: platform),
        throwsA(isA<MissingApiBaseUrlError>()),
      );
    }
  });
}
