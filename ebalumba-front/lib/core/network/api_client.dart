import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/config/app_config.dart';

class ApiClient {
  ApiClient({Dio? dio, AppConfig? config})
    : _dio =
          dio ??
          Dio(
            BaseOptions(
              baseUrl: (config ?? AppConfig.current).apiBaseUrl,
              connectTimeout: const Duration(seconds: 8),
              receiveTimeout: const Duration(seconds: 12),
            ),
          );

  final Dio _dio;

  Future<Response<T>> get<T>(String path, {Map<String, dynamic>? query}) {
    return _dio.get<T>(path, queryParameters: query);
  }

  Future<Response<T>> post<T>(String path, {Object? data}) {
    return _dio.post<T>(path, data: data);
  }

  Future<Response<T>> put<T>(String path, {Object? data}) {
    return _dio.put<T>(path, data: data);
  }
}
