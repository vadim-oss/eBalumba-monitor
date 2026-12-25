import 'package:ebalumba_front/core/network/sse_parser.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('parses official-alert.updated SSE frame', () {
    final parser = SseParser();
    expect(parser.addLine('id: 18:4'), isNull);
    expect(parser.addLine('event: official-alert.updated'), isNull);
    expect(
      parser.addLine(
        'data: {"regionId":"18","alertType":"STORM","active":true,"eventVersion":4}',
      ),
      isNull,
    );
    final event = parser.addLine('');
    expect(event, isNotNull);
    expect(event!.id, '18:4');
    expect(event.type, 'official-alert.updated');
    expect(event.data['regionId'], '18');
    expect(event.data['active'], isTrue);
    expect(event.data['eventVersion'], 4);
  });

  test('joins multiline data and ignores comments', () {
    final parser = SseParser();
    parser.addLine(': keep-alive');
    parser.addLine('event: heartbeat');
    parser.addLine('data: {"ok":');
    parser.addLine('data: true}');
    final event = parser.addLine('');
    expect(event!.type, 'heartbeat');
    expect(event.data['ok'], isTrue);
  });

  test('data that is not a JSON object becomes an empty payload', () {
    final parser = SseParser();
    parser.addLine('event: threat.updated');
    parser.addLine('data: [1, 2]');
    expect(parser.addLine('')!.data, isEmpty);

    parser.addLine('event: threat.updated');
    parser.addLine('data: {not json');
    expect(parser.addLine('')!.data, isEmpty);
  });
}
