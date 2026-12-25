import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';

const mapDataMaxAttempts = 3;

const mapDataRetryDelays = <Duration>[
  Duration(seconds: 2),
  Duration(seconds: 5),
];

typedef LoadRegionCatalog =
    Future<RegionCatalog> Function({required bool forceRefresh});

typedef LoadCommunityCatalog =
    Future<RegionCatalog> Function(
      String stateId, {
      required bool forceRefresh,
    });

/// Loads state and community geometry for the home map.
///
/// In-flight calls share one request. A force refresh or a [reload]
/// requested during that request runs once after it, instead of in parallel.
/// Failed loads retry with [retryDelays] and stop after [maxAttempts].
class MapDataController {
  MapDataController({
    required this.loadStates,
    required this.loadCommunities,
    required this.readSavedRegion,
    this.maxAttempts = mapDataMaxAttempts,
    this.retryDelays = mapDataRetryDelays,
    Future<void> Function(Duration duration)? delay,
    this.onState,
  }) : _delay = delay ?? Future<void>.delayed;

  final LoadRegionCatalog loadStates;
  final LoadCommunityCatalog loadCommunities;
  final Future<SavedRegion> Function() readSavedRegion;
  final int maxAttempts;
  final List<Duration> retryDelays;
  final Future<void> Function(Duration duration) _delay;
  void Function(MapDataState state)? onState;

  MapDataState state = MapDataState.initial;
  Future<void>? _inFlight;

  /// Another pass was requested while one was in flight.
  bool _pendingRun = false;

  /// That pass bypasses the cached catalogues.
  bool _pendingForce = false;
  bool _disposed = false;

  /// Loads the catalogues, retrying failed attempts; also the retry action
  /// of the map fallback and of a reconnect.
  Future<void> load() {
    return _schedule(forceRefresh: false, attempts: maxAttempts);
  }

  Future<void> refresh() {
    return _schedule(forceRefresh: true, attempts: 1);
  }

  /// Loads again for a changed saved region from the version-checked
  /// catalogues. A load in flight may have read the previous region, so this
  /// one runs after it.
  Future<void> reload() {
    return _schedule(forceRefresh: false, attempts: 1, rerun: true);
  }

  void dispose() {
    _disposed = true;
    onState = null;
  }

  Future<void> _schedule({
    required bool forceRefresh,
    required int attempts,
    bool rerun = false,
  }) {
    if (_disposed) {
      return Future<void>.value();
    }
    if (forceRefresh || rerun) {
      _pendingRun = true;
    }
    if (forceRefresh) {
      _pendingForce = true;
    }
    final current = _inFlight;
    if (current != null) {
      return current;
    }
    final drain = _drain(forceRefresh: forceRefresh, attempts: attempts);
    _inFlight = drain;
    return drain.whenComplete(() {
      if (identical(_inFlight, drain)) {
        _inFlight = null;
      }
    });
  }

  Future<void> _drain({
    required bool forceRefresh,
    required int attempts,
  }) async {
    var force = forceRefresh || _pendingForce;
    var attemptBudget = attempts;
    _pendingRun = false;
    _pendingForce = false;
    while (!_disposed) {
      await _attemptSequence(forceRefresh: force, maxAttempts: attemptBudget);
      if (_disposed || !_pendingRun) {
        return;
      }
      force = _pendingForce;
      attemptBudget = 1;
      _pendingRun = false;
      _pendingForce = false;
    }
  }

  Future<void> _attemptSequence({
    required bool forceRefresh,
    required int maxAttempts,
  }) async {
    final attempts = maxAttempts < 1 ? 1 : maxAttempts;
    var force = forceRefresh;
    for (var attempt = 0; attempt < attempts; attempt++) {
      if (_disposed) {
        return;
      }
      if (_pendingRun) {
        force = force || _pendingForce;
        _pendingRun = false;
        _pendingForce = false;
      }
      _emitPhase(_phaseForAttempt(attempt));
      try {
        final next = await _fetch(forceRefresh: force);
        if (_disposed) {
          return;
        }
        if (!next.hasUsableGeometry) {
          throw const MapGeometryUnavailable();
        }
        _emit(next);
        return;
      } catch (error, stack) {
        if (_disposed) {
          return;
        }
        logAppError('map_data', error, stack);
        final canRetry = attempt < attempts - 1;
        if (!canRetry) {
          _emitFailure(error);
          return;
        }
        _emitPhase(MapDataPhase.recovering);
        await _delay(_delayFor(attempt));
      }
    }
  }

  Future<MapDataState> _fetch({required bool forceRefresh}) async {
    final saved = await readSavedRegion();
    final stateId = saved.stateId;
    final communityId = saved.communityId;
    final states = await loadStates(forceRefresh: forceRefresh);
    if (!catalogHasUsableGeometry(states.items)) {
      throw const MapGeometryUnavailable();
    }
    var communities = const <AdminRegion>[];
    var contextCommunities = const <AdminRegion>[];
    if (stateId != null) {
      try {
        final catalog = await loadCommunities(
          stateId,
          forceRefresh: forceRefresh,
        );
        communities = catalog.items;
      } catch (error, stack) {
        logAppError('map_data', error, stack);
      }
      final parent = coverageParentOf(
        states.items.where((state) => state.id == stateId).firstOrNull,
        states.items,
      );
      if (parent != null) {
        try {
          final catalog = await loadCommunities(
            parent.id,
            forceRefresh: forceRefresh,
          );
          contextCommunities = catalog.items;
        } catch (error, stack) {
          logAppError('map_data', error, stack);
        }
      }
    }
    return mapDataFromCatalogs(
      states: states,
      communities: communities,
      contextCommunities: contextCommunities,
      savedStateId: stateId,
      savedCommunityId: communityId,
    );
  }

  MapDataPhase _phaseForAttempt(int attempt) {
    if (attempt == 0 &&
        !state.hasUsableGeometry &&
        state.phase != MapDataPhase.failure) {
      return MapDataPhase.loading;
    }
    return MapDataPhase.recovering;
  }

  Duration _delayFor(int failedAttempt) {
    if (retryDelays.isEmpty) {
      return Duration.zero;
    }
    final index = failedAttempt < retryDelays.length
        ? failedAttempt
        : retryDelays.length - 1;
    return retryDelays[index];
  }

  void _emitPhase(MapDataPhase phase) {
    if (state.phase == phase && state.error == null) {
      return;
    }
    _emit(state.copyWith(phase: phase, clearError: true));
  }

  void _emitFailure(Object error) {
    if (state.hasUsableGeometry) {
      _emit(state.copyWith(phase: MapDataPhase.ready, clearError: true));
      return;
    }
    _emit(state.copyWith(phase: MapDataPhase.failure, error: error));
  }

  void _emit(MapDataState next) {
    if (_disposed) {
      return;
    }
    state = next;
    onState?.call(next);
  }
}

class MapGeometryUnavailable implements Exception {
  const MapGeometryUnavailable();

  @override
  String toString() => 'Map geometry is unavailable';
}
