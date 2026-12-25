import 'dart:async';

import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/application/location_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The saved notification region. Screens and data that depend on the region
/// watch this provider instead of reading the store themselves, so a saved
/// change reaches them regardless of how the user navigates back.
final savedRegionProvider =
    AsyncNotifierProvider<SavedRegionNotifier, SavedRegion>(
      SavedRegionNotifier.new,
    );

class SavedRegionNotifier extends AsyncNotifier<SavedRegion> {
  @override
  Future<SavedRegion> build() {
    // Travel mode saves the region from the service's own engine; re-read it
    // at once while the app is open, not only when the app is resumed.
    final changes = ref
        .read(travelServiceControlProvider)
        .regionChanges
        .listen((_) => unawaited(reload()));
    ref.onDispose(changes.cancel);
    return _read();
  }

  /// Re-reads the store after a save. Listeners are notified only when the
  /// region actually changed.
  Future<void> reload() async {
    final next = await _read();
    if (state.valueOrNull == next) {
      return;
    }
    state = AsyncData(next);
  }

  Future<SavedRegion> _read() => ref.read(settingsStoreProvider).readRegion();
}
