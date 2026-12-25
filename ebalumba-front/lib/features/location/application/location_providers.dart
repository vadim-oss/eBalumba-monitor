import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/features/location/data/geolocator_region_locator.dart';
import 'package:ebalumba_front/features/location/data/platform_device_settings.dart';
import 'package:ebalumba_front/features/location/data/travel_service_channel.dart';
import 'package:ebalumba_front/features/location/domain/device_settings.dart';
import 'package:ebalumba_front/features/location/domain/local_territory_resolver.dart';
import 'package:ebalumba_front/features/location/domain/region_locator.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final regionLocatorProvider = Provider<RegionLocator>(
  (ref) => const GeolocatorRegionLocator(),
);

final travelServiceControlProvider = Provider<TravelServiceControl>(
  (ref) => PlatformTravelServiceControl(),
);

final deviceSettingsProvider = Provider<DeviceSettings>(
  (ref) => PlatformDeviceSettings(
    requestNotifications: () =>
        ref.read(localNotificationServiceProvider).requestPermission(),
  ),
);

final localTerritoryResolverProvider = Provider<LocalTerritoryResolver>(
  (ref) => const LocalTerritoryResolver(),
);
