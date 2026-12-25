import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/application/settings_coordinator.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class NotificationEditorState {
  const NotificationEditorState({
    required this.loading,
    this.busy = false,
    this.message,
    this.catalog = const [],
    this.baseline = NotificationPreferences.empty,
    this.draft = NotificationPreferences.empty,
  });

  final bool loading;
  final bool busy;

  /// Latest one-shot message for the screen.
  final SettingsMessage? message;
  final List<ThreatTypeConfig> catalog;
  final NotificationPreferences baseline;
  final NotificationPreferences draft;

  bool get dirty => draft != baseline;

  bool get canSave => !loading && !busy && dirty;

  NotificationEditorState copyWith({
    bool? loading,
    bool? busy,
    SettingsMessage? message,
    List<ThreatTypeConfig>? catalog,
    NotificationPreferences? baseline,
    NotificationPreferences? draft,
  }) {
    return NotificationEditorState(
      loading: loading ?? this.loading,
      busy: busy ?? this.busy,
      message: message ?? this.message,
      catalog: catalog ?? this.catalog,
      baseline: baseline ?? this.baseline,
      draft: draft ?? this.draft,
    );
  }
}

class NotificationEditor extends AutoDisposeNotifier<NotificationEditorState> {
  final _messages = SettingsMessageSequence();

  @override
  NotificationEditorState build() =>
      const NotificationEditorState(loading: true);

  SettingsCoordinator get _coordinator => ref.read(settingsCoordinatorProvider);

  AppLocalizations get _l10n => ref.read(appLocalizationsProvider);

  Future<void> load() async {
    state = state.copyWith(loading: true);
    try {
      final settings = await _coordinator.loadNotificationSettings();
      state = NotificationEditorState(
        loading: false,
        message: state.message,
        catalog: settings.catalog,
        baseline: settings.preferences,
        draft: settings.preferences,
      );
    } catch (error) {
      state = state.copyWith(
        loading: false,
        message: _messages.error(
          settingsErrorText(_l10n, error, fallback: _l10n.settingsLoadFailed),
        ),
      );
    }
  }

  void update(NotificationPreferences draft) {
    state = state.copyWith(draft: draft);
  }

  /// Returns true only when the draft was actually persisted.
  Future<bool> save() async {
    if (state.busy) {
      return false;
    }
    final draft = state.draft;
    state = state.copyWith(busy: true);
    try {
      await _coordinator.saveNotificationPreferences(draft);
      state = state.copyWith(busy: false, baseline: draft, draft: draft);
      return true;
    } catch (error) {
      state = state.copyWith(
        busy: false,
        draft: draft,
        message: _messages.error(settingsErrorText(_l10n, error)),
      );
      return false;
    }
  }
}

final notificationEditorProvider =
    AutoDisposeNotifierProvider<NotificationEditor, NotificationEditorState>(
      NotificationEditor.new,
    );
