import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

void installAppErrorHandlers() {
  FlutterError.onError = FlutterError.presentError;

  PlatformDispatcher.instance.onError = (error, stack) {
    logAppError('platform_error', error, stack);
    return true;
  };
}

/// Console line for an error handled in place; nothing is sent anywhere.
/// Debug builds print `[tag] error` and the stack trace when there is one.
/// Release builds print only `[tag]` and the kind of error, since messages
/// can carry user data. A request error never shows its query or body
/// (they carry the installation id), only method, path and status.
void logAppError(String tag, Object error, [StackTrace? stack]) {
  final description = describeAppError(error, detailed: kDebugMode);
  if (kDebugMode && stack != null) {
    debugPrint('[$tag] $description\n$stack');
    return;
  }
  debugPrint('[$tag] $description');
}

/// [error] for [logAppError]: a request error as its type, method, path and
/// status; anything else as its text with [detailed], else its type.
String describeAppError(Object error, {required bool detailed}) {
  if (error is DioException) {
    final request = error.requestOptions;
    final status = error.response?.statusCode;
    return 'DioException(${error.type.name}) ${request.method} '
        '${request.uri.path}${status == null ? '' : ' $status'}';
  }
  return detailed ? '$error' : '${error.runtimeType}';
}

T guardSync<T>(T Function() action, {required T fallback}) {
  try {
    return action();
  } catch (error, stack) {
    logAppError('guard_sync', error, stack);
    return fallback;
  }
}
