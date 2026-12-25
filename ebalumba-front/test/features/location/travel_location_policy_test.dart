import 'package:ebalumba_front/features/location/domain/travel_location_policy.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final now = DateTime.utc(2026, 9, 29, 12);

  test('ignores inaccurate fixes and border flicker', () {
    final decision = decideTravelUpdate(
      now: now,
      lastStateId: 'lakeshire',
      lastCommunityId: 'city',
      recent: [
        _fix(now, 'eastmarch', 'a', accuracy: 500),
        _fix(now, 'eastmarch', 'a'),
        _fix(now, 'lakeshire', 'city'),
        _fix(now, 'eastmarch', 'a'),
      ],
    );

    expect(decision.publish, isFalse);
  });

  test('publishes one confirmed change and skips the same ids', () {
    final recent = [
      _fix(now, 'eastmarch', 'ashford'),
      _fix(now, 'eastmarch', 'ashford'),
      _fix(now, 'eastmarch', 'ashford'),
    ];
    final first = decideTravelUpdate(
      now: now,
      lastStateId: 'lakeshire',
      lastCommunityId: 'city',
      lastSentAt: now.subtract(const Duration(minutes: 3)),
      recent: recent,
    );
    expect(first.publish, isTrue);
    expect(first.stateId, 'eastmarch');
    expect(first.communityId, 'ashford');

    final repeat = decideTravelUpdate(
      now: now,
      lastStateId: 'eastmarch',
      lastCommunityId: 'ashford',
      lastSentAt: now.subtract(const Duration(minutes: 3)),
      recent: recent,
    );
    expect(repeat.publish, isFalse);
  });

  test('approximate policy accepts km-level fixes that precise ignores', () {
    final recent = [
      _fix(now, 'eastmarch', 'ashford', accuracy: 3000),
      _fix(now, 'eastmarch', 'ashford', accuracy: 3000),
      _fix(now, 'eastmarch', 'ashford', accuracy: 3000),
    ];

    final precise = decideTravelUpdate(
      now: now,
      lastStateId: 'lakeshire',
      lastCommunityId: 'city',
      recent: recent,
      policy: TravelLocationPolicy.forPrecision(precise: true),
    );
    final approximate = decideTravelUpdate(
      now: now,
      lastStateId: 'lakeshire',
      lastCommunityId: 'city',
      recent: recent,
      policy: TravelLocationPolicy.forPrecision(precise: false),
    );

    expect(precise.publish, isFalse);
    expect(approximate.publish, isTrue);
    expect(approximate.communityId, 'ashford');
  });

  test('the precision policies are the standard and approximate ones', () {
    expect(
      TravelLocationPolicy.forPrecision(precise: true),
      same(TravelLocationPolicy.standard),
    );
    expect(
      TravelLocationPolicy.forPrecision(precise: false),
      same(TravelLocationPolicy.approximate),
    );
    expect(TravelLocationPolicy.standard.requiredConsistentFixes, 3);
    expect(
      TravelLocationPolicy.standard.minInterval,
      const Duration(minutes: 2),
    );
  });

  test('a policy with one required fix publishes at once', () {
    const single = TravelLocationPolicy(
      requiredConsistentFixes: 1,
      minInterval: Duration(seconds: 15),
    );
    final decision = decideTravelUpdate(
      now: now,
      lastStateId: 'lakeshire',
      lastCommunityId: 'city',
      recent: [_fix(now, 'eastmarch', 'ashford')],
      policy: single,
    );
    expect(decision.publish, isTrue);
  });
}

TravelFix _fix(
  DateTime at,
  String stateId,
  String communityId, {
  double accuracy = 40,
}) {
  return TravelFix(
    accuracyMeters: accuracy,
    stateId: stateId,
    communityId: communityId,
    at: at,
  );
}
