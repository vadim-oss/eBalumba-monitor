class MapHeightLimits {
  const MapHeightLimits(this.minFraction, this.maxFraction);

  static const handleExtent = 36.0;
  static const minMapExtent = 120.0;
  static const minContentExtent = 96.0;

  final double minFraction;
  final double maxFraction;

  factory MapHeightLimits.forAvailableHeight(double availableHeight) {
    final body = availableHeight - handleExtent;
    if (body <= minMapExtent) {
      return const MapHeightLimits(0.2, 0.2);
    }
    final min = (minMapExtent / body).clamp(0.12, 0.5).toDouble();
    var max = ((body - minContentExtent) / body).clamp(0.12, 0.85).toDouble();
    if (max < min) {
      max = min;
    }
    return MapHeightLimits(min, max);
  }

  double clamp(double fraction) {
    if (!fraction.isFinite) {
      return minFraction;
    }
    return fraction.clamp(minFraction, maxFraction).toDouble();
  }

  double mapExtent({
    required double availableHeight,
    required double heightFraction,
    required bool collapsed,
  }) {
    final body = (availableHeight - handleExtent).clamp(0.0, double.infinity);
    final fraction = collapsed ? minFraction : clamp(heightFraction);
    return body * fraction;
  }
}
