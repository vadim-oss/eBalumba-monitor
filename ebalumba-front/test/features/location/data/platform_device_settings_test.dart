import 'package:ebalumba_front/features/location/data/platform_device_settings.dart';
import 'package:ebalumba_front/features/location/data/travel_service_channel.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test(
    'the notification permission is asked through the one Dart request',
    () async {
      final calls = <MethodCall>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(travelLocationChannel, (call) async {
            calls.add(call);
            return null;
          });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(travelLocationChannel, null);
      });
      var requests = 0;
      final settings = PlatformDeviceSettings(
        requestNotifications: () async {
          requests += 1;
          return true;
        },
        androidBackground: true,
      );

      await settings.requestNotificationPermission();

      expect(requests, 1);
      expect(calls, isEmpty, reason: 'the travel channel asks for nothing');
    },
  );

  test('without the travel service nothing is asked', () async {
    var requests = 0;
    final settings = PlatformDeviceSettings(
      requestNotifications: () async {
        requests += 1;
        return true;
      },
      androidBackground: false,
    );

    await settings.requestNotificationPermission();

    expect(requests, 0);
    expect(await settings.openBatterySettings(), isFalse);
  });
}
