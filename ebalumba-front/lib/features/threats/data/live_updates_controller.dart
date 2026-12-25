import 'dart:async';

import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/core/network/sse_client.dart';
import 'package:ebalumba_front/core/network/sse_event.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:flutter/widgets.dart';

class LiveUpdatesController with WidgetsBindingObserver {
  LiveUpdatesController({
    required this._sse,
    required this._resyncOfficial,
    required this._applyOfficial,
    required this._resyncThreats,
    required this._resyncInfo,
    this.primeThreats,
    this.announceThreat,
    this.primeInfo,
    this.announceInfo,
    this._reloadFailedLoads,
    this._resyncMap,
    this._reloadSavedRegion,
    this._relevantStateIds,
    this.debounce = const Duration(milliseconds: 300),
  });

  final SseClient _sse;
  final Future<void> Function() _resyncOfficial;
  final void Function(Map<String, dynamic> data) _applyOfficial;
  final Future<List<ThreatEvent>> Function() _resyncThreats;
  final Future<List<InfoEvent>> Function() _resyncInfo;
  final Future<void> Function()? _resyncMap;

  /// Loads again what failed to load before (the hazard-type catalogue or
  /// the notification preferences); its failure does not stop the snapshot
  /// reload.
  final Future<void> Function()? _reloadFailedLoads;

  /// Travel mode may change the saved region from a background engine while
  /// the app is hidden; re-read it before resyncing.
  final Future<void> Function()? _reloadSavedRegion;

  /// Snapshot reloads (start, reconnect, resume, region change) prime the
  /// annunciators so nothing already known is announced again.
  final void Function(List<ThreatEvent> events)? primeThreats;

  /// A live `threat.updated` for the event id, with the refetched list.
  final void Function(String eventId, List<ThreatEvent> events)? announceThreat;
  final void Function(List<InfoEvent> events)? primeInfo;
  final void Function(InfoEvent event)? announceInfo;

  /// States whose hazard and information updates concern the user (see
  /// [coverageGroupStateIds]); null applies every update.
  final Set<String>? Function()? _relevantStateIds;

  /// Updates arriving within this window are fetched with one request.
  final Duration debounce;

  final _threatBatch = _UpdateBatch();
  final _infoBatch = _UpdateBatch();
  bool _started = false;
  bool _stopped = false;
  String? _lastEventId;
  Duration _backoff = const Duration(seconds: 1);

  void start() {
    if (_started) {
      return;
    }
    _started = true;
    _stopped = false;
    WidgetsBinding.instance.addObserver(this);
    unawaited(_loop());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(_resyncAfterResume());
    }
  }

  Future<void> dispose() async {
    _stopped = true;
    _threatBatch.cancel();
    _infoBatch.cancel();
    WidgetsBinding.instance.removeObserver(this);
    await _sse.close();
  }

  Future<void> _loop() async {
    while (!_stopped) {
      final cancelled = await _guarded('sse', _session);
      if (_stopped || cancelled) {
        return;
      }
      await Future<void>.delayed(_backoff);
      final nextSeconds = (_backoff.inSeconds * 2).clamp(1, 30);
      _backoff = Duration(seconds: nextSeconds);
    }
  }

  /// One stream session. The stream does not replay what was published
  /// before it opened, so the snapshots are loaded once it is open; updates
  /// that arrive while they load are held and applied after them. The
  /// session ends when the stream ends or fails, or when the snapshots fail
  /// to load.
  Future<void> _session() async {
    final ended = Completer<void>();
    void fail(Object error, StackTrace stack) {
      if (!ended.isCompleted) {
        ended.completeError(error, stack);
      } else if (!_stopped && !_isCancel(error)) {
        logAppError('sse', error, stack);
      }
    }

    final held = <SseEvent>[];
    var snapshotLoaded = false;
    var opened = false;
    final subscription = _sse
        .connect(
          lastEventId: _lastEventId,
          onOpen: () {
            if (opened) {
              return;
            }
            opened = true;
            _resync().then((_) {
              snapshotLoaded = true;
              final pending = [...held];
              held.clear();
              if (!_stopped) {
                pending.forEach(_handle);
              }
            }, onError: fail);
          },
        )
        .listen(
          (event) {
            if (_stopped) {
              return;
            }
            _backoff = const Duration(seconds: 1);
            if (event.id != null && event.id!.isNotEmpty) {
              _lastEventId = event.id;
            }
            if (snapshotLoaded) {
              _handle(event);
            } else {
              held.add(event);
            }
          },
          onError: fail,
          onDone: () {
            if (!ended.isCompleted) {
              ended.complete();
            }
          },
        );
    try {
      await ended.future;
    } catch (_) {
      // A session that ends with an error stops the connection, so the next
      // session opens a new one.
      unawaited(subscription.cancel());
      await _sse.close();
      rethrow;
    }
  }

  Future<void> _resyncAfterResume() {
    return _guarded('sse', () async {
      await _reloadSavedRegion?.call();
      await _resync();
    });
  }

  /// Runs [action] and logs what it throws under [tag]; after [dispose] and
  /// for a cancelled request nothing is logged. Returns whether the action
  /// ended in a cancelled request, which also ends the reconnect loop.
  Future<bool> _guarded(String tag, Future<void> Function() action) async {
    try {
      await action();
    } on DioException catch (error) {
      if (_isCancel(error)) {
        return true;
      }
      if (!_stopped) {
        logAppError(tag, error);
      }
    } catch (error, stack) {
      if (!_stopped) {
        logAppError(tag, error, stack);
      }
    }
    return false;
  }

  static bool _isCancel(Object error) =>
      error is DioException && error.type == DioExceptionType.cancel;

  Future<void> _resync() async {
    _startMapResync();
    final reloadFailedLoads = _reloadFailedLoads;
    if (reloadFailedLoads != null) {
      await _guarded('failed_loads_resync', reloadFailedLoads);
    }
    await _resyncOfficial();
    final threats = await _resyncThreats();
    primeThreats?.call(threats);
    final info = await _resyncInfo();
    primeInfo?.call(info);
  }

  /// Loads the hazard and information snapshots of a newly saved region and
  /// primes the annunciators with them: what already exists there is shown
  /// but never announced, and only later changes are.
  Future<void> primeRegionSnapshots() {
    return _guarded('region_prime', () async {
      final threats = await _resyncThreats();
      if (_stopped) {
        return;
      }
      primeThreats?.call(threats);
      final info = await _resyncInfo();
      if (_stopped) {
        return;
      }
      primeInfo?.call(info);
    }).then((_) {});
  }

  void _startMapResync() {
    final resyncMap = _resyncMap;
    if (resyncMap == null) {
      return;
    }
    unawaited(_guarded('map_resync', resyncMap));
  }

  void _handle(SseEvent event) {
    switch (event.type) {
      case 'official-alert.updated':
        _applyOfficial(event.data);
      case 'threat.updated':
        if (_concernsUser(event.data)) {
          _threatBatch.add(eventIdOf(event.data), debounce, () {
            return _guarded('threat_resync', _flushThreatUpdates);
          });
        }
      case 'info.updated':
        if (_concernsUser(event.data)) {
          _infoBatch.add(eventIdOf(event.data), debounce, () {
            return _guarded('info_resync', _flushInfoUpdates);
          });
        }
      default:
        break;
    }
  }

  bool _concernsUser(Map<String, dynamic> data) {
    return isValidEventUpdate(data) &&
        updateConcernsStates(data, _relevantStateIds?.call());
  }

  Future<void> _flushThreatUpdates() async {
    final eventIds = _threatBatch.take();
    if (_stopped || eventIds.isEmpty) {
      return;
    }
    final events = await _resyncThreats();
    for (final eventId in eventIds) {
      announceThreat?.call(eventId, events);
    }
  }

  Future<void> _flushInfoUpdates() async {
    final eventIds = _infoBatch.take();
    if (_stopped || eventIds.isEmpty) {
      return;
    }
    final events = await _resyncInfo();
    for (final eventId in eventIds) {
      for (final item in events) {
        if (item.id == eventId) {
          announceInfo?.call(item);
          break;
        }
      }
    }
  }
}

/// Event ids collected until the debounce timer fires, in arrival order.
class _UpdateBatch {
  final _eventIds = <String>[];
  Timer? _timer;

  void add(String eventId, Duration delay, Future<void> Function() flush) {
    if (!_eventIds.contains(eventId)) {
      _eventIds.add(eventId);
    }
    _timer?.cancel();
    _timer = Timer(delay, () => unawaited(flush()));
  }

  List<String> take() {
    final taken = [..._eventIds];
    _eventIds.clear();
    return taken;
  }

  void cancel() {
    _timer?.cancel();
    _eventIds.clear();
  }
}

/// Trimmed `eventId` of a `threat.updated` or `info.updated` payload.
String eventIdOf(Map<String, dynamic> data) =>
    data['eventId']?.toString().trim() ?? '';

/// A `threat.updated` or `info.updated` payload with an event id and a
/// positive integer version.
bool isValidEventUpdate(Map<String, dynamic> data) {
  if (eventIdOf(data).isEmpty) {
    return false;
  }
  return _asPositiveInt(data['eventVersion']) != null;
}

/// Whether an update with this payload can change the lists of the user's
/// [stateIds]. A payload without `stateId` is country-wide and always
/// applies; so does every update when [stateIds] is null.
bool updateConcernsStates(Map<String, dynamic> data, Set<String>? stateIds) {
  if (stateIds == null) {
    return true;
  }
  final stateId = data['stateId']?.toString().trim() ?? '';
  if (stateId.isEmpty || data['scopeType'] == 'COUNTRY') {
    return true;
  }
  return stateIds.contains(stateId);
}

/// The states whose events the home screen lists for [stateId]: the state,
/// its threat coverage parent and the states covered by either, as
/// `GET /threats/current?includeCoverageGroup=true` returns them. Null when
/// [stateId] is unknown or missing from [states], so nothing is filtered.
Set<String>? coverageGroupStateIds(String? stateId, List<AdminRegion> states) {
  if (stateId == null) {
    return null;
  }
  AdminRegion? selected;
  for (final state in states) {
    if (state.id == stateId) {
      selected = state;
      break;
    }
  }
  if (selected == null) {
    return null;
  }
  final roots = {
    stateId,
    if (selected.threatCoverageParentId case final parent?
        when parent.isNotEmpty)
      parent,
  };
  return {
    ...roots,
    for (final state in states)
      if (roots.contains(state.threatCoverageParentId)) state.id,
  };
}

/// A whole number above zero; null for fractions and anything else.
int? _asPositiveInt(Object? value) {
  if (value is num && value % 1 != 0) {
    return null;
  }
  final parsed = asInt(value);
  return parsed != null && parsed > 0 ? parsed : null;
}
