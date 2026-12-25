import 'dart:async';

import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/network/sse_client.dart';
import 'package:ebalumba_front/core/network/sse_event.dart';

/// An SSE connection that opens at once, stays open and never delivers an
/// event, for widget tests of screens that start live updates. Every
/// connect opens a new session.
class SilentSseClient extends SseClient {
  SilentSseClient()
    : super(
        dio: Dio(BaseOptions(baseUrl: 'http://test')),
        baseUrl: 'http://test',
      );

  StreamController<SseEvent>? _events;

  @override
  Stream<SseEvent> connect({String? lastEventId, void Function()? onOpen}) {
    unawaited(_events?.close());
    final events = StreamController<SseEvent>();
    _events = events;
    onOpen?.call();
    return events.stream;
  }

  @override
  Future<void> close() async {
    final events = _events;
    _events = null;
    if (events != null && !events.isClosed) {
      await events.close();
    }
  }
}
