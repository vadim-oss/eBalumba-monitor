import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a request error is described without its query', () {
    final error = DioException(
      requestOptions: RequestOptions(
        baseUrl: 'http://api.test/v1',
        path: '/preferences',
        queryParameters: {'installationId': 'install-secret'},
      ),
      response: Response<void>(
        requestOptions: RequestOptions(path: '/preferences'),
        statusCode: 404,
      ),
      type: DioExceptionType.badResponse,
    );

    for (final detailed in [true, false]) {
      final text = describeAppError(error, detailed: detailed);
      expect(text, 'DioException(badResponse) GET /v1/preferences 404');
      expect(text, isNot(contains('install-secret')));
    }
  });

  test('other errors keep their text only in detail', () {
    final error = StateError('region lakeshire');

    expect(describeAppError(error, detailed: true), contains('lakeshire'));
    expect(describeAppError(error, detailed: false), 'StateError');
  });
}
