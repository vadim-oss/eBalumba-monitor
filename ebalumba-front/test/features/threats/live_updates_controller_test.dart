import 'dart:async';

import 'package:dio/dio.dart';
import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/core/network/sse_client.dart';
import 'package:ebalumba_front/core/network/sse_event.dart';
import 'package:ebalumba_front/core/notifications/local_notification_service.dart';
import 'package:ebalumba_front/features/location/data/geo_repository.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:ebalumba_front/features/threats/data/live_updates_controller.dart';
import 'package:ebalumba_front/features/threats/domain/hazard_annunciator.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/hazard_events.dart';
import '../../support/recording_api_client.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('ignores heartbeat and malformed event updates', () async {
    expect(isValidEventUpdate(const {}), isFalse);
    expect(isValidEventUpdate({'eventId': '', 'eventVersion': 2}), isFalse);
    expect(
      isValidEventUpdate({'eventId': 'event-1', 'eventVersion': 0}),
      isFalse,
    );
    expect(
      isValidEventUpdate({'eventId': 'event-1', 'eventVersion': 1.5}),
      isFalse,
    );
    expect(
      isValidEventUpdate({
        'eventId': 'event-1',
        'eventVersion': 2,
        'status': 'STALE',
      }),
      isTrue,
    );

    final sse = _ScriptedSseClient();
    var threatResyncs = 0;
    var infoResyncs = 0;
    final applied = <Map<String, dynamic>>[];
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: applied.add,
      resyncThreats: () async {
        threatResyncs += 1;
        return const <ThreatEvent>[];
      },
      resyncInfo: () async {
        infoResyncs += 1;
        return const <InfoEvent>[];
      },
      debounce: Duration.zero,
    );
    addTearDown(controller.dispose);
    controller.start();
    await sse.connected.future;
    await pumpEventQueue();
    final threatsBefore = threatResyncs;
    final infoBefore = infoResyncs;

    sse
      ..add(const SseEvent(type: 'heartbeat', data: {}))
      ..add(
        const SseEvent(
          type: 'threat.updated',
          data: {'eventId': 'event-1', 'eventVersion': 0},
        ),
      )
      ..add(
        const SseEvent(
          type: 'info.updated',
          data: {'eventId': '', 'eventVersion': 2},
        ),
      );
    await pumpEventQueue();

    expect(threatResyncs, threatsBefore);
    expect(infoResyncs, infoBefore);
    expect(applied, isEmpty);
  });

  test(
    'valid STALE threat.updated refetches GET /threats/current once',
    () async {
      SharedPreferences.setMockInitialValues({
        'state_id': 'state-1',
        'current_community_id': 'community-1',
      });

      final sse = _ScriptedSseClient();
      final api = RecordingApiClient();
      final container = ProviderContainer(
        overrides: [
          apiClientProvider.overrideWithValue(api),
          sseClientProvider.overrideWithValue(sse),
          geoRepositoryProvider.overrideWithValue(_OutlineGeoRepository()),
        ],
      );
      addTearDown(container.dispose);

      container.listen(currentThreatsProvider, (_, __) {});
      await container.read(currentThreatsProvider.future);
      container.read(liveUpdatesProvider);
      await sse.connected.future;
      await container.read(currentThreatsProvider.future);
      await pumpEventQueue();

      final baseline = api.currentCount;
      expect(baseline, greaterThan(0));

      sse.add(const SseEvent(type: 'heartbeat', data: {}));
      await pumpEventQueue();
      expect(api.currentCount, baseline);

      sse.add(
        const SseEvent(
          type: 'threat.updated',
          data: {'eventId': '', 'eventVersion': 0},
        ),
      );
      await pumpEventQueue();
      expect(api.currentCount, baseline);

      sse.add(
        const SseEvent(
          type: 'threat.updated',
          data: {'eventId': 'event-1', 'eventVersion': 2, 'status': 'STALE'},
        ),
      );
      await Future<void>.delayed(const Duration(milliseconds: 350));
      await container.read(currentThreatsProvider.future);
      expect(api.currentCount, baseline + 1);
    },
  );

  test('valid info.updated refetches GET /info/current', () async {
    SharedPreferences.setMockInitialValues({
      'state_id': 'state-1',
      'current_community_id': 'community-1',
    });

    final sse = _ScriptedSseClient();
    final api = RecordingApiClient();
    final container = ProviderContainer(
      overrides: [
        apiClientProvider.overrideWithValue(api),
        sseClientProvider.overrideWithValue(sse),
        geoRepositoryProvider.overrideWithValue(_OutlineGeoRepository()),
      ],
    );
    addTearDown(container.dispose);

    container.listen(currentThreatsProvider, (_, __) {});
    container.listen(currentInfoProvider, (_, __) {});
    await container.read(currentThreatsProvider.future);
    await container.read(currentInfoProvider.future);
    container.read(liveUpdatesProvider);
    await sse.connected.future;
    await container.read(currentInfoProvider.future);
    await pumpEventQueue();

    final baseline = api.infoCount;
    expect(baseline, greaterThan(0));

    sse.add(
      const SseEvent(
        type: 'info.updated',
        data: {'eventId': 'info-1', 'eventVersion': 2, 'status': 'ACTIVE'},
      ),
    );
    await Future<void>.delayed(const Duration(milliseconds: 350));
    await container.read(currentInfoProvider.future);
    expect(api.infoCount, baseline + 1);
  });

  test(
    'primes the hazard snapshot, then hands live threat updates over',
    () async {
      final sse = _ScriptedSseClient();
      var current = [hazardEvent()];
      final primed = <List<ThreatEvent>>[];
      final announced = <String>[];
      final controller = LiveUpdatesController(
        sse: sse,
        resyncOfficial: () async {},
        applyOfficial: (_) {},
        resyncThreats: () async => current,
        resyncInfo: () async => const <InfoEvent>[],
        primeThreats: primed.add,
        announceThreat: (eventId, events) =>
            announced.add('$eventId:${events.length}'),
        debounce: Duration.zero,
      );
      addTearDown(controller.dispose);

      controller.start();
      await sse.connected.future;
      await pumpEventQueue();
      expect(primed.single.single.id, 'event-1');
      expect(announced, isEmpty);

      current = [hazardEvent(), hazardEvent(id: 'event-2')];
      sse.add(
        const SseEvent(
          type: 'threat.updated',
          data: {'eventId': 'event-2', 'eventVersion': 1},
        ),
      );
      await pumpEventQueue();

      expect(announced, ['event-2:2']);
      expect(primed, hasLength(1));
    },
  );

  testWidgets(
    'a burst of updates is fetched once and every event is announced',
    (tester) async {
      final sse = _HoldingSseClient();
      var threatResyncs = 0;
      var infoResyncs = 0;
      final announcedThreats = <String>[];
      final announcedInfo = <String>[];
      final controller = LiveUpdatesController(
        sse: sse,
        resyncOfficial: () async {},
        applyOfficial: (_) {},
        resyncThreats: () async {
          threatResyncs += 1;
          return [hazardEvent()];
        },
        resyncInfo: () async {
          infoResyncs += 1;
          return [_info('info-1'), _info('info-2')];
        },
        announceThreat: (eventId, _) => announcedThreats.add(eventId),
        announceInfo: (event) => announcedInfo.add(event.id),
      );
      addTearDown(controller.dispose);

      controller.start();
      await tester.pump();
      expect(sse.connectCount, 1);
      expect(threatResyncs, 1);
      expect(infoResyncs, 1);

      for (final id in ['event-1', 'event-2', 'event-1']) {
        sse.add(
          SseEvent(
            type: 'threat.updated',
            data: {'eventId': id, 'eventVersion': 2},
          ),
        );
        await tester.pump(const Duration(milliseconds: 100));
      }
      for (final id in ['info-1', 'info-2']) {
        sse.add(
          SseEvent(
            type: 'info.updated',
            data: {'eventId': id, 'eventVersion': 2},
          ),
        );
      }
      await tester.pump(const Duration(milliseconds: 100));
      expect(threatResyncs, 1, reason: 'still inside the debounce window');
      expect(infoResyncs, 1);

      await tester.pump(const Duration(milliseconds: 300));
      expect(threatResyncs, 2);
      expect(infoResyncs, 2);
      expect(announcedThreats, ['event-1', 'event-2']);
      expect(announcedInfo, ['info-1', 'info-2']);
    },
  );

  testWidgets('updates of states outside the coverage group are ignored', (
    tester,
  ) async {
    final sse = _HoldingSseClient();
    var threatResyncs = 0;
    var infoResyncs = 0;
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async {
        threatResyncs += 1;
        return const [];
      },
      resyncInfo: () async {
        infoResyncs += 1;
        return const <InfoEvent>[];
      },
      relevantStateIds: () => {'LAKESHIRE', 'ARCADIA_CITY'},
    );
    addTearDown(controller.dispose);

    controller.start();
    await tester.pump();
    expect(threatResyncs, 1);
    expect(infoResyncs, 1);

    Future<void> deliver(String type, Map<String, dynamic> data) async {
      sse.add(SseEvent(type: type, data: {'eventVersion': 1, ...data}));
      await tester.pump(const Duration(milliseconds: 400));
    }

    await deliver('threat.updated', {
      'eventId': 'far-away',
      'scopeType': 'COMMUNITY',
      'stateId': 'EASTMARCH',
    });
    await deliver('info.updated', {
      'eventId': 'far-info',
      'scopeType': 'STATE',
      'stateId': 'EASTMARCH',
    });
    expect(threatResyncs, 1);
    expect(infoResyncs, 1);

    await deliver('threat.updated', {
      'eventId': 'in-group',
      'scopeType': 'STATE',
      'stateId': 'ARCADIA_CITY',
    });
    expect(threatResyncs, 2);

    await deliver('threat.updated', {
      'eventId': 'nationwide',
      'scopeType': 'COUNTRY',
      'stateId': null,
    });
    await deliver('info.updated', {
      'eventId': 'nationwide-info',
      'scopeType': 'COUNTRY',
      'stateId': null,
    });
    expect(threatResyncs, 3);
    expect(infoResyncs, 2);
  });

  testWidgets(
    'opens the stream before loading snapshots and applies updates that '
    'arrive while they load',
    (tester) async {
      final log = <String>[];
      final sse = _HoldingSseClient(log: log);
      final snapshotGate = Completer<void>();
      var current = [hazardEvent()];
      final primed = <List<String>>[];
      final announced = <String>[];
      var threatLoads = 0;
      final controller = LiveUpdatesController(
        sse: sse,
        resyncOfficial: () async => log.add('official snapshot'),
        applyOfficial: (data) => log.add('official ${data['id']}'),
        resyncThreats: () async {
          threatLoads += 1;
          final snapshot = current;
          if (threatLoads == 1) {
            log.add('threat snapshot');
            await snapshotGate.future;
          }
          return snapshot;
        },
        resyncInfo: () async => const <InfoEvent>[],
        primeThreats: (events) => primed.add([for (final e in events) e.id]),
        announceThreat: (eventId, events) => announced.add(eventId),
        debounce: Duration.zero,
      );
      addTearDown(controller.dispose);

      controller.start();
      await tester.pump();
      expect(log, ['connect', 'official snapshot', 'threat snapshot']);

      // Published after the snapshot was read, while it is still loading.
      current = [hazardEvent(), hazardEvent(id: 'event-2')];
      sse
        ..add(
          const SseEvent(
            type: 'threat.updated',
            data: {'eventId': 'event-2', 'eventVersion': 1},
          ),
        )
        ..add(
          const SseEvent(
            type: 'official-alert.updated',
            data: {'id': 'alert-1'},
          ),
        );
      await tester.pump();
      expect(announced, isEmpty, reason: 'held until the snapshot is primed');
      expect(log, isNot(contains('official alert-1')));

      snapshotGate.complete();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 10));

      expect(primed, [
        ['event-1'],
      ]);
      expect(log.last, 'official alert-1');
      expect(announced, ['event-2']);
      expect(threatLoads, 2);
      expect(sse.connectCount, 1);
    },
  );

  test('a new region snapshot primes the annunciators', () async {
    final sse = _ScriptedSseClient();
    var current = [hazardEvent()];
    final primedThreats = <List<String>>[];
    final primedInfo = <List<String>>[];
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => current,
      resyncInfo: () async => [_info('info-9')],
      primeThreats: (events) =>
          primedThreats.add([for (final e in events) e.id]),
      primeInfo: (events) => primedInfo.add([for (final e in events) e.id]),
    );
    addTearDown(controller.dispose);

    controller.start();
    await sse.connected.future;
    await pumpEventQueue();
    current = [hazardEvent(id: 'event-far')];

    await controller.primeRegionSnapshots();

    expect(primedThreats, [
      ['event-1'],
      ['event-far'],
    ]);
    expect(primedInfo, hasLength(2));
    expect(primedInfo.last, ['info-9']);
  });

  test('saving another region primes the hazard annunciator with its '
      'snapshot', () async {
    SharedPreferences.setMockInitialValues({'state_id': 'state-1'});
    final sse = _ScriptedSseClient();
    final api = RecordingApiClient();
    final annunciator = _PrimeRecordingAnnunciator();
    final container = ProviderContainer(
      overrides: [
        apiClientProvider.overrideWithValue(api),
        sseClientProvider.overrideWithValue(sse),
        geoRepositoryProvider.overrideWithValue(_OutlineGeoRepository()),
        hazardAnnunciatorProvider.overrideWithValue(annunciator),
      ],
    );
    addTearDown(container.dispose);

    container.listen(currentThreatsProvider, (_, __) {});
    container.read(liveUpdatesProvider);
    await sse.connected.future;
    await pumpEventQueue();
    expect(annunciator.primes, 1);

    await container
        .read(settingsStoreProvider)
        .saveRegion(stateId: 'state-2', clearCommunity: true);
    await container.read(savedRegionProvider.notifier).reload();
    await pumpEventQueue();

    expect(annunciator.primes, 2);
    expect(api.queries['/threats/current']?['stateId'], 'state-2');
  });

  test('coverage group of a state follows the threat coverage parent', () {
    const states = [
      AdminRegion(id: 'LAKESHIRE', name: 'Lakeshire', type: 'STATE'),
      AdminRegion(
        id: 'ARCADIA_CITY',
        name: 'Arcadia City',
        type: 'STATE',
        threatCoverageParentId: 'LAKESHIRE',
      ),
      AdminRegion(id: 'EASTMARCH', name: 'Eastmarch', type: 'STATE'),
    ];
    expect(coverageGroupStateIds('LAKESHIRE', states), {
      'LAKESHIRE',
      'ARCADIA_CITY',
    });
    expect(coverageGroupStateIds('ARCADIA_CITY', states), {
      'LAKESHIRE',
      'ARCADIA_CITY',
    });
    expect(coverageGroupStateIds('EASTMARCH', states), {'EASTMARCH'});
    expect(coverageGroupStateIds('UNKNOWN', states), isNull);
    expect(coverageGroupStateIds(null, states), isNull);
  });

  testWidgets('pending map resync does not delay sse connect', (tester) async {
    final sse = _HoldingSseClient();
    final gate = Completer<void>();
    var mapResyncs = 0;
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => const [],
      resyncInfo: () async => const <InfoEvent>[],
      resyncMap: () {
        mapResyncs += 1;
        return gate.future;
      },
    );
    addTearDown(() async {
      if (!gate.isCompleted) {
        gate.complete();
      }
      await controller.dispose();
    });

    controller.start();
    await tester.pump();

    expect(mapResyncs, 1);
    expect(gate.isCompleted, isFalse);
    expect(sse.connectCount, 1);
  });

  testWidgets('map resync error does not prevent sse connect', (tester) async {
    final sse = _HoldingSseClient();
    var mapResyncs = 0;
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => const [],
      resyncInfo: () async => const <InfoEvent>[],
      resyncMap: () async {
        mapResyncs += 1;
        throw StateError('map down');
      },
    );
    addTearDown(controller.dispose);

    controller.start();
    await tester.pump();

    expect(mapResyncs, 1);
    expect(sse.connectCount, 1);
  });

  testWidgets('map resync runs on each resync cycle even when snapshots fail', (
    tester,
  ) async {
    final sse = _HoldingSseClient();
    var mapResyncs = 0;
    var infoResyncs = 0;
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => const [],
      resyncInfo: () async {
        infoResyncs += 1;
        if (infoResyncs == 1) {
          throw StateError('backend down');
        }
        return const <InfoEvent>[];
      },
      resyncMap: () async {
        mapResyncs += 1;
      },
    );
    addTearDown(controller.dispose);

    controller.start();
    await tester.pump();
    expect(infoResyncs, 1);
    expect(mapResyncs, 1);
    expect(sse.connectCount, 1);

    await tester.pump(const Duration(seconds: 1));
    expect(mapResyncs, 2);
    expect(sse.connectCount, 2);

    controller.didChangeAppLifecycleState(AppLifecycleState.resumed);
    await tester.pump();
    expect(mapResyncs, 3);
  });

  test(
    'open sse stream leaves the map loading until geometry arrives',
    () async {
      SharedPreferences.setMockInitialValues({});
      final geometryReady = Completer<void>();
      final sse = _ScriptedSseClient();
      final api = RecordingApiClient();
      final geo = _OutlineGeoRepository(pending: geometryReady.future);
      final container = ProviderContainer(
        overrides: [
          apiClientProvider.overrideWithValue(api),
          sseClientProvider.overrideWithValue(sse),
          geoRepositoryProvider.overrideWithValue(geo),
        ],
      );
      addTearDown(() {
        if (!geometryReady.isCompleted) {
          geometryReady.complete();
        }
        container.dispose();
      });

      expect(container.read(mapDataProvider).phase, MapDataPhase.loading);
      container.read(liveUpdatesProvider);
      await sse.connected.future;
      await pumpEventQueue();

      expect(geo.stateCalls, 1);
      expect(container.read(mapDataProvider).phase, isNot(MapDataPhase.ready));

      geometryReady.complete();
      await pumpEventQueue();

      expect(container.read(mapDataProvider).hasUsableGeometry, isTrue);
      expect(container.read(mapDataProvider).phase, MapDataPhase.ready);
    },
  );

  testWidgets('a failed snapshot load reopens the stream after backoff', (
    tester,
  ) async {
    final sse = _HoldingSseClient();
    var resyncs = 0;
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => const [],
      resyncInfo: () async {
        resyncs += 1;
        if (resyncs == 1) {
          throw StateError('backend down');
        }
        return <InfoEvent>[];
      },
    );
    addTearDown(controller.dispose);

    controller.start();
    await tester.pump();
    expect(resyncs, 1);
    expect(sse.connectCount, 1);

    await tester.pump(const Duration(seconds: 1));
    expect(resyncs, 2);
    expect(sse.connectCount, 2);

    await tester.pump(const Duration(seconds: 5));
    expect(resyncs, 2, reason: 'the second session loaded its snapshots');
    expect(sse.connectCount, 2);
  });

  testWidgets('resume resync error does not reconnect by itself', (
    tester,
  ) async {
    final sse = _HoldingSseClient();
    var resyncs = 0;
    final controller = LiveUpdatesController(
      sse: sse,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => const [],
      resyncInfo: () async {
        resyncs += 1;
        throw StateError('backend down');
      },
    );
    addTearDown(controller.dispose);

    controller.start();
    await tester.pump();
    expect(resyncs, 1);
    expect(sse.connectCount, 1);

    controller.didChangeAppLifecycleState(AppLifecycleState.resumed);
    await tester.pump(const Duration(milliseconds: 500));

    expect(resyncs, 2);
    expect(sse.connectCount, 1, reason: 'only the backoff reconnects');
    await controller.dispose();
    await tester.pump(const Duration(seconds: 2));
    expect(sse.connectCount, 1);
  });

  testWidgets('cancel and dispose do not reconnect', (tester) async {
    final cancelled = _HoldingSseClient();
    var cancelResyncs = 0;
    final cancelController = LiveUpdatesController(
      sse: cancelled,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => const [],
      resyncInfo: () async {
        cancelResyncs += 1;
        throw DioException(
          requestOptions: RequestOptions(path: '/info/current'),
          type: DioExceptionType.cancel,
        );
      },
    );
    addTearDown(cancelController.dispose);
    cancelController.start();
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));
    expect(cancelResyncs, 1);
    expect(cancelled.connectCount, 1);

    final disposed = _HoldingSseClient();
    var disposeResyncs = 0;
    final disposeController = LiveUpdatesController(
      sse: disposed,
      resyncOfficial: () async {},
      applyOfficial: (_) {},
      resyncThreats: () async => const [],
      resyncInfo: () async {
        disposeResyncs += 1;
        throw StateError('backend down');
      },
    );
    disposeController.start();
    await tester.pump();
    expect(disposeResyncs, 1);
    await disposeController.dispose();
    await tester.pump(const Duration(seconds: 2));
    expect(disposeResyncs, 1);
    expect(disposed.connectCount, 1);
  });
}

InfoEvent _info(String id) {
  return InfoEvent.tryFromJson({
    'id': id,
    'version': 2,
    'status': 'ACTIVE',
    'horizon': 'SHORT_LIVED',
    'scopeType': 'STATE',
    'summary': 'Advisory $id',
    'lastEvidenceAt': DateTime.now().toUtc().toIso8601String(),
    'expiresAt': DateTime.now()
        .toUtc()
        .add(const Duration(hours: 1))
        .toIso8601String(),
    'region': {'stateId': 'LAKESHIRE', 'stateName': 'Lakeshire'},
    'items': <dynamic>[],
  })!;
}

/// Every connect opens a new session at once ([onOpen] runs before the
/// stream is returned); [add] delivers to the latest session.
class _HoldingSseClient extends SseClient {
  _HoldingSseClient({this.log})
    : super(
        dio: Dio(BaseOptions(baseUrl: 'http://test')),
        baseUrl: 'http://test',
      );

  /// Receives `connect` on every connect, in order with what the test logs.
  final List<String>? log;
  StreamController<SseEvent>? _controller;
  int connectCount = 0;

  void add(SseEvent event) => _controller!.add(event);

  @override
  Stream<SseEvent> connect({String? lastEventId, void Function()? onOpen}) {
    connectCount += 1;
    log?.add('connect');
    unawaited(_controller?.close());
    final controller = StreamController<SseEvent>();
    _controller = controller;
    onOpen?.call();
    return controller.stream;
  }

  @override
  Future<void> close() {
    final controller = _controller;
    if (controller != null && !controller.isClosed) {
      unawaited(controller.close());
    }
    return Future<void>.value();
  }
}

class _ScriptedSseClient extends SseClient {
  _ScriptedSseClient()
    : super(
        dio: Dio(BaseOptions(baseUrl: 'http://test')),
        baseUrl: 'http://test',
      );

  StreamController<SseEvent>? _controller;
  final connected = Completer<void>();

  void add(SseEvent event) => _controller!.add(event);

  @override
  Stream<SseEvent> connect({String? lastEventId, void Function()? onOpen}) {
    unawaited(_controller?.close());
    final controller = StreamController<SseEvent>();
    _controller = controller;
    onOpen?.call();
    if (!connected.isCompleted) {
      connected.complete();
    }
    return controller.stream;
  }

  @override
  Future<void> close() async {
    final controller = _controller;
    if (controller != null && !controller.isClosed) {
      unawaited(controller.close());
    }
  }
}

class _PrimeRecordingAnnunciator extends HazardAnnunciator {
  _PrimeRecordingAnnunciator()
    : super(
        notifier: _NoNotifier(),
        speak: (_, _) async {},
        playSound: () async {},
      );

  int primes = 0;

  @override
  Future<void> prime(List<ThreatEvent> events) async {
    primes += 1;
  }
}

class _NoNotifier implements HazardNotifier {
  @override
  Future<bool> isAvailable() async => false;

  @override
  Future<void> show(HazardNotification notification) async {}

  @override
  Future<void> cancel(String eventId) async {}
}

class _OutlineGeoRepository extends GeoRepository {
  _OutlineGeoRepository({this.pending})
    : super(ApiClient(dio: Dio(BaseOptions(baseUrl: 'http://test'))));

  final Future<void>? pending;

  int stateCalls = 0;

  @override
  Future<RegionCatalog> communities(
    String stateId, {
    bool forceRefresh = false,
  }) async {
    return const RegionCatalog(version: '1', items: []);
  }

  @override
  Future<RegionCatalog> states({bool forceRefresh = false}) async {
    stateCalls++;
    final pending = this.pending;
    if (pending != null) {
      await pending;
    }
    return RegionCatalog(
      version: '1',
      items: [
        AdminRegion(
          id: 'lakeshire',
          name: 'Lakeshire',
          type: 'STATE',
          geometry: GeoJsonPolygonGeometry.tryParse(const {
            'type': 'Polygon',
            'coordinates': [
              [
                [-25.0, 46.0],
                [-24.0, 46.0],
                [-24.0, 47.0],
                [-25.0, 47.0],
                [-25.0, 46.0],
              ],
            ],
          }),
        ),
      ],
    );
  }
}
