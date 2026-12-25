import 'dart:math' as math;

import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/map/presentation/map_palette.dart';
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart' hide Path;

/// Shown while region geometry is loading or unavailable: the bundled country
/// outline drawn in neutral map colours, with the load status on top.
class MapFallback extends StatelessWidget {
  const MapFallback({
    super.key,
    required this.phase,
    this.geometry,
    this.onRetry,
  });

  final MapDataPhase phase;
  final GeoJsonPolygonGeometry? geometry;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final geometry = this.geometry;
    final palette = MapPalette.of(context);
    final message = _messageFor(context.l10n, phase);
    return ColoredBox(
      color: palette.background,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (geometry != null)
            CustomPaint(
              painter: CountryOutlinePainter(
                geometry,
                fill: palette.land,
                stroke: palette.coastline,
              ),
              child: const SizedBox.expand(),
            ),
          if (message != null)
            Center(
              child: _FallbackStatus(
                message: message,
                showProgress:
                    phase == MapDataPhase.loading ||
                    phase == MapDataPhase.recovering,
                onRetry: phase == MapDataPhase.failure ? onRetry : null,
              ),
            ),
        ],
      ),
    );
  }
}

class _FallbackStatus extends StatelessWidget {
  const _FallbackStatus({
    required this.message,
    required this.showProgress,
    required this.onRetry,
  });

  final String message;
  final bool showProgress;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: Theme.of(
            context,
          ).colorScheme.surfaceContainer.withValues(alpha: 0.9),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (showProgress) ...[
                const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                const SizedBox(height: 12),
              ],
              Text(
                message,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyLarge,
              ),
              if (onRetry != null) ...[
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: onRetry,
                  child: Text(context.l10n.commonRetry),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

String? _messageFor(AppLocalizations l10n, MapDataPhase phase) {
  switch (phase) {
    case MapDataPhase.loading:
      return l10n.mapLoading;
    case MapDataPhase.recovering:
      return l10n.mapUpdating;
    case MapDataPhase.failure:
      return l10n.mapUnavailable;
    case MapDataPhase.ready:
      return null;
  }
}

/// Fits the outline into the canvas (equirectangular, aspect preserved) and
/// draws it with a flat fill and a thin stroke.
class CountryOutlinePainter extends CustomPainter {
  CountryOutlinePainter(
    this.geometry, {
    required this.fill,
    required this.stroke,
  });

  final GeoJsonPolygonGeometry geometry;
  final Color fill;
  final Color stroke;

  @override
  void paint(Canvas canvas, Size size) {
    final path = _outlinePath(geometry, size);
    if (path == null) {
      return;
    }
    canvas.drawPath(path, Paint()..color = fill);
    canvas.drawPath(
      path,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.5
        ..color = stroke,
    );
  }

  @override
  bool shouldRepaint(covariant CountryOutlinePainter oldDelegate) {
    return !identical(oldDelegate.geometry, geometry) ||
        oldDelegate.fill != fill ||
        oldDelegate.stroke != stroke;
  }
}

Path? _outlinePath(GeoJsonPolygonGeometry geometry, Size size) {
  final bounds = geometry.bounds();
  if (bounds == null || size.isEmpty) {
    return null;
  }
  const padding = 12.0;
  final availableWidth = math.max(0.0, size.width - padding * 2);
  final availableHeight = math.max(0.0, size.height - padding * 2);
  final lonSpan = bounds.northEast.longitude - bounds.southWest.longitude;
  final latSpan = bounds.northEast.latitude - bounds.southWest.latitude;
  if (lonSpan <= 0 ||
      latSpan <= 0 ||
      availableWidth <= 0 ||
      availableHeight <= 0) {
    return null;
  }
  final scale = math.min(availableWidth / lonSpan, availableHeight / latSpan);
  final originX = (size.width - lonSpan * scale) / 2;
  final originY = (size.height - latSpan * scale) / 2;

  double xOf(double longitude) {
    return originX + (longitude - bounds.southWest.longitude) * scale;
  }

  double yOf(double latitude) {
    return originY + (bounds.northEast.latitude - latitude) * scale;
  }

  final path = Path()..fillType = PathFillType.evenOdd;
  for (final polygon in geometry.polygons) {
    _addRing(path, polygon.outer, xOf, yOf);
    for (final hole in polygon.holes) {
      _addRing(path, hole, xOf, yOf);
    }
  }
  return path;
}

void _addRing(
  Path path,
  List<LatLng> ring,
  double Function(double longitude) xOf,
  double Function(double latitude) yOf,
) {
  if (ring.length < 3) {
    return;
  }
  path.moveTo(xOf(ring.first.longitude), yOf(ring.first.latitude));
  for (final point in ring.skip(1)) {
    path.lineTo(xOf(point.longitude), yOf(point.latitude));
  }
  path.close();
}
