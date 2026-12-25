import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/network/sse_client.dart';
import 'package:ebalumba_front/core/network/sse_event.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a silent connection ends with SseIdleTimeoutException', () async {
    final adapter = _StreamAdapter();
    final client = _client(adapter);
    addTearDown(client.close);

    final events = <SseEvent>[];
    Object? failure;
    final done = Completer<void>();
    client.connect().listen(
      events.add,
      onError: (Object error) => failure = error,
      onDone: done.complete,
    );
    await adapter.opened.future;
    adapter.send('event: heartbeat\ndata: {}\n\n');

    await done.future.timeout(const Duration(seconds: 2));
    expect(events.map((event) => event.type), ['heartbeat']);
    expect(failure, isA<SseIdleTimeoutException>());
    expect(adapter.cancelled, isTrue);
  });

  test('heartbeats within the idle timeout keep the connection open', () async {
    final adapter = _StreamAdapter();
    final client = _client(adapter);
    addTearDown(client.close);

    final events = <SseEvent>[];
    Object? failure;
    var done = false;
    client.connect().listen(
      events.add,
      onError: (Object error) => failure = error,
      onDone: () => done = true,
    );
    await adapter.opened.future;
    for (var i = 0; i < 6; i++) {
      adapter.send('event: heartbeat\ndata: {}\n\n');
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }

    expect(events, hasLength(6));
    expect(failure, isNull);
    expect(done, isFalse);
  });
}

SseClient _client(_StreamAdapter adapter) {
  final dio = Dio(BaseOptions(baseUrl: 'http://test'))
    ..httpClientAdapter = adapter;
  return SseClient(
    dio: dio,
    baseUrl: 'http://test',
    idleTimeout: const Duration(milliseconds: 150),
  );
}

/// Answers GET /stream with a body fed by [send] and never closed by itself.
class _StreamAdapter implements HttpClientAdapter {
  final _body = StreamController<Uint8List>();
  final opened = Completer<void>();
  bool cancelled = false;

  void send(String text) => _body.add(Uint8List.fromList(utf8.encode(text)));

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    unawaited(cancelFuture?.then((_) => cancelled = true));
    opened.complete();
    return ResponseBody(
      _body.stream,
      200,
      headers: {
        Headers.contentTypeHeader: ['text/event-stream'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}
