import 'package:ebalumba_front/core/storage/local_settings_store.dart';
import 'package:ebalumba_front/core/storage/map_layout_preference.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('round-trips a normalized fraction and collapsed flag', () async {
    SharedPreferences.setMockInitialValues({});
    final store = LocalSettingsStore();

    await store.saveMapLayout(
      const MapLayoutPreference(heightFraction: 0.4, collapsed: true),
    );

    final loaded = await store.readMapLayout();
    expect(loaded.heightFraction, 0.4);
    expect(loaded.collapsed, isTrue);
  });

  test('a stored height outside (0, 1] uses the default height', () async {
    for (final stored in [0.0, -0.2, 1.5]) {
      SharedPreferences.setMockInitialValues({
        'map_height_fraction': stored,
        'map_collapsed': true,
      });

      final loaded = await LocalSettingsStore().readMapLayout();
      expect(
        loaded.heightFraction,
        MapLayoutPreference.defaultHeightFraction,
        reason: '$stored',
      );
      expect(loaded.collapsed, isTrue);
    }
  });

  test('a height outside (0, 1] is refused on save', () async {
    SharedPreferences.setMockInitialValues({});
    expect(
      () => LocalSettingsStore().saveMapLayout(
        const MapLayoutPreference(heightFraction: 0, collapsed: false),
      ),
      throwsArgumentError,
    );
  });

  test('missing keys use the fallback layout', () async {
    SharedPreferences.setMockInitialValues({});
    final loaded = await LocalSettingsStore().readMapLayout();
    expect(loaded.heightFraction, MapLayoutPreference.defaultHeightFraction);
    expect(loaded.collapsed, isFalse);
  });
}
