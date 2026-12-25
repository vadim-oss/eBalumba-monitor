import 'dart:async';

import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/device_settings.dart';
import 'package:ebalumba_front/features/location/domain/local_territory_resolver.dart';
import 'package:ebalumba_front/features/location/domain/region_locator.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_state.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';

export 'package:ebalumba_front/features/settings/application/region_settings_state.dart';

/// Draft for the combined region screen. Persists only region ids and location mode.
class RegionSettingsController {
  RegionSettingsController({
    required this.loadSavedRegion,
    required this.loadStates,
    required this.loadCommunities,
    required this.persist,
    required this.locator,
    required this.travel,
    required this.deviceSettings,
    required this.l10n,
    this.resolver = const LocalTerritoryResolver(),
    this.readTravelLastUpdate,
    this.detectTimeout = const Duration(seconds: 40),
    this.onState,
  });

  final Future<SavedRegion> Function() loadSavedRegion;
  final Future<RegionCatalog> Function({required bool forceRefresh}) loadStates;
  final Future<RegionCatalog> Function(
    String stateId, {
    required bool forceRefresh,
  })
  loadCommunities;

  /// Shared save sequence (backend installation, first-install preferences,
  /// local store). See `SettingsCoordinator.persist`.
  final Future<void> Function(LocationPersistRequest request) persist;

  /// One-shot fixes for detecting the region.
  final RegionLocator locator;

  /// The travel-mode service.
  final TravelServiceControl travel;
  final DeviceSettings deviceSettings;

  /// Source of the texts of [RegionSettingsState.message] and `foundLabel`.
  final AppLocalizations l10n;
  final LocalTerritoryResolver resolver;
  final Future<DateTime?> Function()? readTravelLastUpdate;

  /// Upper bound for one detection, so `detecting` (which disables saving)
  /// can never stay on when a platform location call does not return.
  final Duration detectTimeout;
  void Function(RegionSettingsState state)? onState;

  final _messages = SettingsMessageSequence();
  var _detectRun = 0;
  var _disposed = false;

  RegionSettingsState state = const RegionSettingsState(loading: true);

  void dispose() {
    _disposed = true;
    _detectRun++;
    onState = null;
  }

  Future<void> load() async {
    _emit(state.copyWith(loading: true));
    try {
      final saved = await loadSavedRegion();
      final states = await loadStates(forceRefresh: false);
      var communities = const <AdminRegion>[];
      if (saved.stateId != null) {
        communities = (await loadCommunities(
          saved.stateId!,
          forceRefresh: false,
        )).items;
      }
      final desiredFollow = saved.locationMode == LocationMode.followLocation;
      final actual = await travel.readState();
      final lastUpdate = await readTravelLastUpdate?.call();
      _emit(
        RegionSettingsState(
          loading: false,
          message: state.message,
          states: states.items,
          communities: communities,
          savedStateId: saved.stateId,
          savedCommunityId: saved.communityId,
          savedLocationMode: saved.locationMode,
          stateId: saved.stateId,
          communityId: saved.communityId,
          detectionMethod: saved.locationMode == LocationMode.detectOnRequest
              ? RegionDetectionMethod.detectOnRequest
              : RegionDetectionMethod.manual,
          desiredFollow: desiredFollow,
          permission: state.permission,
          serviceState: desiredFollow && actual == TravelServiceState.stopped
              ? TravelServiceState.suspendedBySystem
              : actual,
          travelLastUpdate: lastUpdate,
        ),
      );
    } catch (error) {
      _emit(
        state.copyWith(
          loading: false,
          message: _messages.error(
            settingsErrorText(
              l10n,
              error,
              fallback: l10n.regionLoadStatesFailed,
            ),
          ),
        ),
      );
    }
  }

  Future<void> selectState(String stateId) async {
    if (state.desiredFollow) {
      return;
    }
    _emit(
      state.copyWith(
        stateId: stateId,
        clearCommunity: true,
        communities: const [],
        detectionMethod: RegionDetectionMethod.manual,
        clearFound: true,
        busy: true,
      ),
    );
    try {
      final communities = (await loadCommunities(
        stateId,
        forceRefresh: false,
      )).items;
      _emit(state.copyWith(communities: communities, busy: false));
    } catch (error) {
      _emit(
        state.copyWith(
          busy: false,
          message: _messages.error(
            settingsErrorText(
              l10n,
              error,
              fallback: l10n.regionLoadCommunitiesFailed,
            ),
          ),
        ),
      );
    }
  }

  void selectCommunity(String? communityId) {
    if (state.desiredFollow) {
      return;
    }
    _emit(
      state.copyWith(
        communityId: communityId,
        clearCommunity: communityId == null,
        detectionMethod: RegionDetectionMethod.manual,
        clearFound: true,
      ),
    );
  }

  void clearState() {
    if (state.desiredFollow) {
      return;
    }
    _emit(
      state.copyWith(
        clearState: true,
        clearCommunity: true,
        communities: const [],
        detectionMethod: RegionDetectionMethod.manual,
        clearFound: true,
      ),
    );
  }

  void applyDetectedRegion({
    required String stateId,
    String? communityId,
    List<AdminRegion>? communities,
    String? foundLabel,
  }) {
    _emit(
      state.copyWith(
        stateId: stateId,
        communityId: communityId,
        clearCommunity: communityId == null,
        communities: communities,
        detectionMethod: RegionDetectionMethod.detectOnRequest,
        foundLabel: foundLabel,
      ),
    );
  }

  void _setPermission(RegionPermissionState permission) {
    _emit(state.copyWith(permission: permission));
  }

  /// One-shot detection. Approximate location is accepted with a warning;
  /// the coordinate is used only for the local lookup and is not kept.
  Future<void> detectCurrentRegion() async {
    if (state.detecting || state.busy) {
      return;
    }
    final outcome = await _detect();
    if (outcome.superseded) {
      return;
    }
    if (outcome.error != null) {
      _emit(state.copyWith(message: _messages.error(outcome.error!)));
    } else if (outcome.approximate) {
      _emit(
        state.copyWith(
          message: _messages.warning(l10n.regionApproximateLocation),
        ),
      );
    }
  }

  /// Travel mode is part of the draft: the service starts or stops after
  /// [save]. Turning it on fills the draft with the current place right away
  /// and locks manual selection, so a hand-picked region is never saved
  /// together with travel mode. The location permission is requested once
  /// and reused by that detection.
  Future<void> setFollowEnabled(bool enabled) async {
    if (!enabled) {
      _emit(state.copyWith(desiredFollow: false));
      return;
    }
    final permission = await locator.ensurePrecisePermission();
    _setPermission(permission);
    if (permission == RegionPermissionState.denied ||
        permission == RegionPermissionState.unknown) {
      _emit(
        state.copyWith(
          desiredFollow: false,
          message: _messages.error(l10n.travelNeedsLocationAccess),
        ),
      );
      return;
    }
    _emit(state.copyWith(desiredFollow: true));
    await deviceSettings.requestNotificationPermission();
    final outcome = await _detect(permission: permission);
    if (outcome.superseded) {
      return;
    }
    if (outcome.error != null && state.stateId == null) {
      // No region yet (first run, or abroad): locked fields and a disabled
      // save button would be a dead end, so keep manual selection instead.
      _emit(
        state.copyWith(
          desiredFollow: false,
          message: _messages.error(l10n.travelNeedsRegion),
        ),
      );
    } else if (outcome.error != null) {
      _emit(
        state.copyWith(message: _messages.warning(l10n.travelPendingDetection)),
      );
    } else if (outcome.approximate) {
      _emit(
        state.copyWith(
          message: _messages.warning(l10n.travelApproximateLocation),
        ),
      );
    }
  }

  /// [permission] is the one the caller already obtained; without it the
  /// detection asks for it.
  Future<_DetectOutcome> _detect({RegionPermissionState? permission}) async {
    final run = ++_detectRun;
    _emit(state.copyWith(detecting: true));
    try {
      return await _detectOnce(run, permission).timeout(detectTimeout);
    } on TimeoutException {
      // Ends this run: its late answer must not overwrite a region the user
      // picks after the timeout.
      _detectRun++;
      return _detectFailed(l10n.regionDetectTimeout);
    }
  }

  /// Whether [run] was replaced by a newer detection or ended by a timeout;
  /// such a run changes nothing and reports nothing.
  bool _superseded(int run) => run != _detectRun;

  Future<_DetectOutcome> _detectOnce(
    int run,
    RegionPermissionState? knownPermission,
  ) async {
    try {
      final permission =
          knownPermission ?? await locator.ensurePrecisePermission();
      if (_superseded(run)) {
        return const _DetectOutcome(superseded: true);
      }
      _setPermission(permission);
      if (permission == RegionPermissionState.denied ||
          permission == RegionPermissionState.unknown) {
        return _detectFailed(l10n.regionDetectNoPermission);
      }
      final sample = await locator.takeOneShot(
        precise: permission == RegionPermissionState.precise,
      );
      if (_superseded(run)) {
        return const _DetectOutcome(superseded: true);
      }
      if (sample == null) {
        return _detectFailed(l10n.regionDetectNoCoordinates);
      }
      final approximate =
          permission == RegionPermissionState.approximateOnly ||
          !sample.precise;
      final communitiesByState = <String, List<AdminRegion>>{};
      final resolved = await resolver.resolve(
        latitude: sample.latitude,
        longitude: sample.longitude,
        states: state.states,
        communitiesOf: (stateId) async {
          final items = (await loadCommunities(
            stateId,
            forceRefresh: false,
          )).items;
          communitiesByState[stateId] = items;
          return items;
        },
      );
      if (_superseded(run)) {
        // The timeout already reported, so this answer stays silent.
        return const _DetectOutcome(superseded: true);
      }
      if (resolved == null) {
        return _detectFailed(l10n.regionDetectOutside);
      }
      final communityName = resolved.communityName;
      applyDetectedRegion(
        stateId: resolved.stateId,
        communityId: resolved.communityId,
        communities: communitiesByState[resolved.stateId] ?? const [],
        foundLabel: communityName == null
            ? l10n.regionFoundWholeState(resolved.stateName)
            : l10n.regionFoundCommunity(resolved.stateName, communityName),
      );
      _emit(state.copyWith(detecting: false));
      return _DetectOutcome(approximate: approximate);
    } catch (error) {
      if (_superseded(run)) {
        return const _DetectOutcome(superseded: true);
      }
      return _detectFailed(
        settingsErrorText(l10n, error, fallback: l10n.regionDetectFailed),
      );
    }
  }

  _DetectOutcome _detectFailed(String error) {
    // The reason only, never the coordinate.
    logAppError('region', 'detection failed: $error');
    _emit(state.copyWith(detecting: false));
    return _DetectOutcome(error: error);
  }

  /// Restarts a travel service that the system stopped. Call from the
  /// visible region screen only.
  Future<void> resumeTravel() async {
    if (!state.desiredFollow ||
        state.savedLocationMode != LocationMode.followLocation) {
      return;
    }
    final serviceState = await _startService();
    _emit(state.copyWith(serviceState: serviceState));
    if (serviceState != TravelServiceState.running) {
      _emit(state.copyWith(message: _messages.error(l10n.travelResumeFailed)));
    }
  }

  Future<void> openBatterySettings() async {
    if (!await deviceSettings.openBatterySettings()) {
      _emit(
        state.copyWith(
          message: _messages.info(l10n.settingsUnavailableOnDevice),
        ),
      );
    }
  }

  Future<void> openAppSettings() async {
    if (!await deviceSettings.openAppSettings()) {
      _emit(
        state.copyWith(
          message: _messages.info(l10n.settingsUnavailableOnDevice),
        ),
      );
    }
  }

  /// Returns true only when the draft was actually persisted.
  Future<bool> save() async {
    if (state.busy) {
      return false;
    }
    final stateId = state.stateId;
    if (stateId == null) {
      _emit(
        state.copyWith(message: _messages.error(l10n.settingsStateRequired)),
      );
      return false;
    }
    final draft = state;
    _emit(state.copyWith(busy: true));
    try {
      await persist(
        LocationPersistRequest(
          stateId: stateId,
          communityId: draft.communityId,
          locationMode: draft.locationMode,
        ),
      );
      final serviceState = await _applyService(draft);
      _emit(
        draft.copyWith(
          busy: false,
          savedStateId: stateId,
          savedCommunityId: draft.communityId,
          clearSavedCommunity: draft.communityId == null,
          savedLocationMode: draft.locationMode,
          serviceState: serviceState,
        ),
      );
      return true;
    } catch (error) {
      _emit(
        draft.copyWith(
          busy: false,
          message: _messages.error(settingsErrorText(l10n, error)),
        ),
      );
      return false;
    }
  }

  /// Starts or stops the travel service to match the saved draft. Service
  /// problems do not fail the save; they show as `suspendedBySystem`.
  Future<TravelServiceState> _applyService(RegionSettingsState draft) async {
    final follow = draft.locationMode == LocationMode.followLocation;
    if (follow) {
      return draft.serviceState == TravelServiceState.running
          ? TravelServiceState.running
          : _startService();
    }
    if (draft.savedLocationMode == LocationMode.followLocation ||
        draft.serviceState != TravelServiceState.stopped) {
      return travel.stop();
    }
    return draft.serviceState;
  }

  Future<TravelServiceState> _startService() async {
    var permission = state.permission;
    if (permission == RegionPermissionState.unknown) {
      permission = await locator.ensurePrecisePermission();
      _setPermission(permission);
    }
    if (permission == RegionPermissionState.denied ||
        permission == RegionPermissionState.unknown) {
      return TravelServiceState.suspendedBySystem;
    }
    final started = await travel.start(
      precise: permission == RegionPermissionState.precise,
    );
    return started == TravelServiceState.running
        ? TravelServiceState.running
        : TravelServiceState.suspendedBySystem;
  }

  void _emit(RegionSettingsState next) {
    state = next;
    if (!_disposed) {
      onState?.call(next);
    }
  }
}

class _DetectOutcome {
  const _DetectOutcome({
    this.error,
    this.approximate = false,
    this.superseded = false,
  });

  final String? error;
  final bool approximate;

  /// A newer detection replaced this one; nothing is shown for it.
  final bool superseded;
}
