import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/config/app_config.dart';
import 'package:ebalumba_front/core/network/sse_event.dart';
import 'package:ebalumba_front/core/network/sse_parser.dart';
import 'package:flutter/foundation.dart';

/// The backend sends `heartbeat` every 25 seconds; a connection that stays
/// silent this long is treated as dead.
const sseIdleTimeout = Duration(seconds: 60);

/// Raised by [SseClient.connect] when nothing arrived for its idle timeout.
class SseIdleTimeoutException implements Exception {
  const SseIdleTimeoutException(this.timeout);

  final Duration timeout;

  @override
  String toString() =>
      'SseIdleTimeoutException: no data for ${timeout.inSeconds} s';
}

class SseClient {
  SseClient({Dio? dio, String? baseUrl, Duration idleTimeout = sseIdleTimeout})
    : this._(dio, baseUrl ?? AppConfig.current.apiBaseUrl, idleTimeout);

  SseClient._(Dio? dio, this.baseUrl, this.idleTimeout)
    : _dio =
          dio ??
          Dio(
            BaseOptions(
              baseUrl: baseUrl,
              connectTimeout: const Duration(seconds: 8),
              receiveTimeout: Duration.zero,
              sendTimeout: const Duration(seconds: 8),
              responseType: ResponseType.stream,
            ),
          );

  final String baseUrl;

  /// The read itself has no timeout ([Duration.zero]); a session that
  /// receives no line for this long ends with [SseIdleTimeoutException].
  final Duration idleTimeout;
  final Dio _dio;
  CancelToken? _cancelToken;

  /// One HTTP GET /stream session. Completes when the server closes or
  /// [close] is called, and fails with [SseIdleTimeoutException] when the
  /// connection stays silent for [idleTimeout]. [onOpen] runs once the
  /// server answered with the stream's headers: from then on every published
  /// change reaches this session, so the caller loads its HTTP snapshots
  /// after it.
  Stream<SseEvent> connect({
    String? lastEventId,
    void Function()? onOpen,
  }) async* {
    _cancelToken?.cancel('replaced');
    final cancelToken = CancelToken();
    _cancelToken = cancelToken;
    final parser = SseParser();

    if (kDebugMode) {
      debugPrint('SSE connect lastEventId=$lastEventId url=$baseUrl/stream');
    }

    final response = await _dio.get<ResponseBody>(
      '/stream',
      cancelToken: cancelToken,
      options: Options(
        responseType: ResponseType.stream,
        receiveTimeout: Duration.zero,
        headers: {
          'Accept': 'text/event-stream',
          'Cache-Control': 'no-cache',
          if (lastEventId != null && lastEventId.isNotEmpty)
            'Last-Event-ID': lastEventId,
        },
      ),
    );

    final body = response.data;
    if (body == null) {
      return;
    }
    onOpen?.call();

    final lines = body.stream
        .cast<List<int>>()
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .timeout(
          idleTimeout,
          onTimeout: (sink) {
            sink.addError(SseIdleTimeoutException(idleTimeout));
            sink.close();
          },
        );

    try {
      await for (final line in lines) {
        final event = parser.addLine(line);
        if (event != null) {
          // The payload is never logged: it carries the event data.
          if (kDebugMode) {
            debugPrint('SSE event type=${event.type} id=${event.id}');
          }
          yield event;
        }
      }
      final trailing = parser.flush();
      if (trailing != null) {
        yield trailing;
      }
    } on SseIdleTimeoutException {
      cancelToken.cancel('idle');
      rethrow;
    } on DioException catch (error) {
      if (CancelToken.isCancel(error) ||
          error.type == DioExceptionType.cancel) {
        return;
      }
      rethrow;
    }
  }

  Future<void> close() async {
    _cancelToken?.cancel('sse closed');
    _cancelToken = null;
  }
}
