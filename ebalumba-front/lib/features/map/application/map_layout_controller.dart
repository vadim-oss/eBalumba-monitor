import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/storage/map_layout_preference.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final mapLayoutProvider =
    NotifierProvider<MapLayoutNotifier, MapLayoutPreference>(
      MapLayoutNotifier.new,
    );

class MapLayoutNotifier extends Notifier<MapLayoutPreference> {
  @override
  MapLayoutPreference build() => MapLayoutPreference.fallback;

  Future<void> load() async {
    state = await ref.read(settingsStoreProvider).readMapLayout();
  }

  Future<void> commitHeight(double fraction) async {
    await _commit(state.copyWith(heightFraction: fraction, collapsed: false));
  }

  Future<void> commitCollapsed(bool collapsed) async {
    await _commit(state.copyWith(collapsed: collapsed));
  }

  Future<void> _commit(MapLayoutPreference next) async {
    final previous = state;
    state = next;
    try {
      await ref.read(settingsStoreProvider).saveMapLayout(next);
    } catch (error, stack) {
      logAppError('map_layout', error, stack);
      state = previous;
    }
  }
}
