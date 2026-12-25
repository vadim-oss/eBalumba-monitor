import 'dart:async';

import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/features/location/domain/travel_location_policy.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Channel between the UI engine and `MainActivity.kt`.
const travelLocationChannel = MethodChannel('com.ebalumba/travel_location');

/// Whether the platform has the travel-mode foreground service (Android).
bool get travelServiceSupported =>
    defaultTargetPlatform == TargetPlatform.android;

/// [TravelServiceControl] over [travelLocationChannel]. Without the
/// service (Windows) it reports stopped and does nothing.
class PlatformTravelServiceControl implements TravelServiceControl {
  PlatformTravelServiceControl({bool? androidBackground})
    : _androidBackground = androidBackground ?? travelServiceSupported;

  final bool _androidBackground;
  StreamController<void>? _regionChanges;

  @override
  Stream<void> get regionChanges {
    if (!_androidBackground) {
      return const Stream.empty();
    }
    final existing = _regionChanges;
    if (existing != null) {
      return existing.stream;
    }
    final controller = StreamController<void>.broadcast();
    _regionChanges = controller;
    travelLocationChannel.setMethodCallHandler((call) async {
      if (call.method == 'regionChanged') {
        controller.add(null);
      }
      return null;
    });
    return controller.stream;
  }

  @override
  Future<TravelServiceState> readState() async {
    if (!_androidBackground) {
      return TravelServiceState.stopped;
    }
    try {
      final running = await travelLocationChannel.invokeMethod<bool>(
        'isRunning',
      );
      return running == true
          ? TravelServiceState.running
          : TravelServiceState.stopped;
    } catch (error, stack) {
      logAppError('travel_location', error, stack);
      return TravelServiceState.stopped;
    }
  }

  @override
  Future<TravelServiceState> start({required bool precise}) async {
    if (!_androidBackground) {
      return TravelServiceState.stopped;
    }
    final policy = TravelLocationPolicy.forPrecision(precise: precise);
    try {
      final started = await travelLocationChannel.invokeMethod<bool>('start', {
        'precise': precise,
        'intervalMs': policy.minInterval.inMilliseconds,
      });
      return started == true
          ? TravelServiceState.running
          : TravelServiceState.stopped;
    } catch (error, stack) {
      logAppError('travel_location', error, stack);
      return TravelServiceState.stopped;
    }
  }

  @override
  Future<TravelServiceState> stop() async {
    if (!_androidBackground) {
      return TravelServiceState.stopped;
    }
    try {
      await travelLocationChannel.invokeMethod<void>('stop');
    } catch (error, stack) {
      logAppError('travel_location', error, stack);
    }
    return TravelServiceState.stopped;
  }
}
