import 'package:ebalumba_front/app/app.dart';
import 'package:ebalumba_front/core/config/app_config.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/format/event_time.dart';
import 'package:ebalumba_front/features/location/background/travel_background_runner.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

Future<void> main() async {
  AppConfig.ensureConfigured();
  WidgetsFlutterBinding.ensureInitialized();
  installAppErrorHandlers();
  await initializeEventTimeFormatting();
  runApp(const ProviderScope(child: EbalumbaApp()));
}

/// Entry point of the travel-mode foreground service engine
/// (`TravelLocationService.kt`). Kept in the main library so the service can
/// start it by name.
@pragma('vm:entry-point')
Future<void> travelLocationMain() => runTravelLocationBackground();
