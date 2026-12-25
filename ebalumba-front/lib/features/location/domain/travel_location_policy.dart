class TravelLocationPolicy {
  const TravelLocationPolicy({
    this.maxAccuracyMeters = 100,
    this.requiredConsistentFixes = 3,
    this.minInterval = const Duration(minutes: 2),
  });

  static const standard = TravelLocationPolicy();

  /// Approximate (coarse) location on Android is reported with a few km of
  /// error; stricter thresholds would drop every fix.
  static const approximate = TravelLocationPolicy(maxAccuracyMeters: 5000);

  static TravelLocationPolicy forPrecision({required bool precise}) {
    return precise ? standard : approximate;
  }

  /// Fixes worse than this accuracy are ignored.
  final double maxAccuracyMeters;

  /// Consecutive usable fixes that must name the same region before it is
  /// published; this, not a travelled distance, filters border flicker.
  final int requiredConsistentFixes;
  final Duration minInterval;
}

class TravelFix {
  const TravelFix({
    required this.accuracyMeters,
    required this.stateId,
    required this.communityId,
    required this.at,
  });

  final double accuracyMeters;
  final String? stateId;
  final String? communityId;
  final DateTime at;
}

class TravelUpdateDecision {
  const TravelUpdateDecision({
    required this.publish,
    this.stateId,
    this.communityId,
  });

  final bool publish;
  final String? stateId;
  final String? communityId;

  static const none = TravelUpdateDecision(publish: false);
}

TravelUpdateDecision decideTravelUpdate({
  required List<TravelFix> recent,
  required String? lastStateId,
  required String? lastCommunityId,
  required DateTime now,
  DateTime? lastSentAt,
  TravelLocationPolicy policy = TravelLocationPolicy.standard,
}) {
  // The updater drops fixes that are too coarse when they arrive; this
  // applies the current [policy] again to fixes kept from a coarser one
  // (precise access granted while travel mode runs).
  final usable = [
    for (final fix in recent)
      if (fix.accuracyMeters <= policy.maxAccuracyMeters) fix,
  ];
  if (usable.length < policy.requiredConsistentFixes) {
    return TravelUpdateDecision.none;
  }
  final tail = usable.sublist(usable.length - policy.requiredConsistentFixes);
  final agreed = tail.every(
    (fix) =>
        fix.stateId == tail.last.stateId &&
        fix.communityId == tail.last.communityId,
  );
  if (!agreed) {
    return TravelUpdateDecision.none;
  }
  final nextState = tail.last.stateId;
  final nextCommunity = tail.last.communityId;
  if (nextState == lastStateId && nextCommunity == lastCommunityId) {
    return TravelUpdateDecision.none;
  }
  if (lastSentAt != null && now.difference(lastSentAt) < policy.minInterval) {
    return TravelUpdateDecision.none;
  }
  return TravelUpdateDecision(
    publish: true,
    stateId: nextState,
    communityId: nextCommunity,
  );
}
