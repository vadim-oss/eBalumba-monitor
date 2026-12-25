import 'package:ebalumba_front/core/format/event_time.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final now = DateTime(2026, 10, 6, 14, 30);

  test('shows only the time for a today event, without milliseconds', () {
    expect(
      formatEventTime(DateTime(2026, 10, 6, 14, 3, 11, 999), now: now),
      '14:03:11',
    );
  });

  test('pads hours, minutes and seconds', () {
    expect(
      formatEventTime(DateTime(2026, 10, 6, 9, 5, 7), now: now),
      '09:05:07',
    );
  });

  test('adds the date for an event before today', () {
    expect(
      formatEventTime(DateTime(2026, 10, 5, 23, 58, 12), now: now),
      '05.10 23:58:12',
    );
  });

  test('uses local time', () {
    final utc = DateTime.utc(2026, 10, 6, 11, 3, 11);
    final local = utc.toLocal();
    expect(
      formatEventTime(utc, now: local),
      '${local.hour.toString().padLeft(2, '0')}:'
      '${local.minute.toString().padLeft(2, '0')}:11',
    );
  });

  test('without seconds for a travel fix', () {
    expect(
      formatEventTime(DateTime(2026, 10, 6, 9, 5, 7), now: now, seconds: false),
      '09:05',
    );
    expect(
      formatEventTime(DateTime(2026, 9, 29, 14, 32), now: now, seconds: false),
      '29.09 14:32',
    );
  });

  test('formats the same once the app locale symbols are loaded', () async {
    final at = DateTime(2026, 10, 5, 23, 58, 12);
    final before = formatEventTime(at, now: now);

    await initializeEventTimeFormatting();

    expect(formatEventTime(at, now: now), before);
    expect(before, '05.10 23:58:12');
  });
}
