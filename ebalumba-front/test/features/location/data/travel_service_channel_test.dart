import 'package:ebalumba_front/features/location/data/travel_service_channel.dart';
import 'package:ebalumba_front/features/location/domain/travel_location_policy.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('windows stub does not report a running background service', () async {
    final service = PlatformTravelServiceControl(androidBackground: false);

    expect(await service.readState(), TravelServiceState.stopped);
    expect(await service.start(precise: true), TravelServiceState.stopped);
    expect(await service.stop(), TravelServiceState.stopped);
  });

  test(
    'start and stop reach the travel channel with the policy interval',
    () async {
      const channel = MethodChannel('com.ebalumba/travel_location');
      final calls = <MethodCall>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls.add(call);
            return call.method == 'start' ? true : null;
          });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(channel, null);
      });
      final service = PlatformTravelServiceControl(androidBackground: true);

      expect(await service.start(precise: false), TravelServiceState.running);
      expect(await service.stop(), TravelServiceState.stopped);

      expect(calls.map((call) => call.method), ['start', 'stop']);
      expect(calls.first.arguments, {
        'precise': false,
        'intervalMs':
            TravelLocationPolicy.approximate.minInterval.inMilliseconds,
      });
      expect(calls.last.arguments, isNull);
    },
  );

  test('start reports stopped when the native service did not start', () async {
    const channel = MethodChannel('com.ebalumba/travel_location');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async => false);
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    });
    final service = PlatformTravelServiceControl(androidBackground: true);

    expect(await service.start(precise: true), TravelServiceState.stopped);
  });

  test('start reports stopped when the travel channel fails', () async {
    const channel = MethodChannel('com.ebalumba/travel_location');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          throw PlatformException(code: 'start_failed');
        });
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    });
    final service = PlatformTravelServiceControl(androidBackground: true);

    expect(await service.start(precise: true), TravelServiceState.stopped);
  });
}
