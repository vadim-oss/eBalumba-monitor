import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/network/api_client.dart';

/// Records every request and answers with empty data: a list for collection
/// endpoints, an empty official-alerts snapshot and an installation id where
/// a map is expected.
class RecordingApiClient extends ApiClient {
  RecordingApiClient() : super(dio: Dio(BaseOptions(baseUrl: 'http://test')));

  /// Paths of all GET requests, in order.
  final paths = <String>[];

  /// Last query sent to each GET path.
  final queries = <String, Map<String, dynamic>?>{};

  /// Bodies of POST and PUT requests, keyed by path.
  final bodies = <String, Object?>{};

  String? lastPath;
  Map<String, dynamic>? lastQuery;

  int get currentCount =>
      paths.where((path) => path == '/threats/current').length;

  int get infoCount => paths.where((path) => path == '/info/current').length;

  @override
  Future<Response<T>> get<T>(String path, {Map<String, dynamic>? query}) async {
    paths.add(path);
    lastPath = path;
    lastQuery = query;
    queries[path] = query;
    return _response<T>(path);
  }

  @override
  Future<Response<T>> post<T>(String path, {Object? data}) async {
    bodies[path] = data;
    return _response<T>(path);
  }

  @override
  Future<Response<T>> put<T>(String path, {Object? data}) async {
    bodies[path] = data;
    return _response<T>(path);
  }

  Response<T> _response<T>(String path) {
    final Object data = switch (path) {
      '/official-alerts/current' => <String, dynamic>{
        'alerts': <dynamic>[],
        'catalog': <dynamic>[],
      },
      '/installations' => <String, dynamic>{'id': 'install-1'},
      '/location' || '/preferences' => <String, dynamic>{},
      _ => <dynamic>[],
    };
    return Response<T>(
      requestOptions: RequestOptions(path: path),
      data: data as T,
      statusCode: 200,
    );
  }
}
