import 'dart:async';

import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/features/map/data/place_labels_catalog.dart';
import 'package:ebalumba_front/features/map/domain/place_label.dart';
import 'package:ebalumba_front/features/map/presentation/map_palette.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

/// State and district centre names, decluttered in screen space and filtered
/// by zoom. Colours follow the theme so labels read on the map background.
class PlaceLabelsLayer extends StatefulWidget {
  const PlaceLabelsLayer({super.key});

  @override
  State<PlaceLabelsLayer> createState() => _PlaceLabelsLayerState();
}

class _PlaceLabelsLayerState extends State<PlaceLabelsLayer> {
  static const _debounce = Duration(milliseconds: 80);

  List<PlaceLabel> _catalog = const [];
  List<PlaceLabel> _visible = const [];
  StreamSubscription<MapEvent>? _events;
  Timer? _debounceTimer;
  bool _listening = false;

  @override
  void initState() {
    super.initState();
    _loadCatalog();
  }

  Future<void> _loadCatalog() async {
    try {
      final catalog = await PlaceLabelsCatalog.load();
      if (!mounted) {
        return;
      }
      setState(() => _catalog = catalog);
      _recompute();
    } catch (error, stack) {
      // Missing asset or parse error: the map still works without labels.
      logAppError('place_labels', error, stack);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_listening) {
      return;
    }
    final controller = MapController.maybeOf(context);
    if (controller == null) {
      return;
    }
    _listening = true;
    _events = controller.mapEventStream.listen(_onMapEvent);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        _recompute();
      }
    });
  }

  void _onMapEvent(MapEvent event) {
    if (event is MapEventMoveEnd ||
        event is MapEventFlingAnimationEnd ||
        event is MapEventDoubleTapZoomEnd ||
        event is MapEventRotateEnd) {
      _debounceTimer?.cancel();
      _recompute();
      return;
    }
    if (event is MapEventMove ||
        event is MapEventScrollWheelZoom ||
        event is MapEventFlingAnimation ||
        event is MapEventDoubleTapZoom ||
        event is MapEventRotate) {
      _debounceTimer?.cancel();
      _debounceTimer = Timer(_debounce, _recompute);
    }
  }

  void _recompute() {
    if (!mounted || _catalog.isEmpty) {
      return;
    }
    final camera = MapController.maybeOf(context)?.camera;
    if (camera == null) {
      return;
    }
    final bounds = camera.visibleBounds;
    final candidates = [
      for (final label in labelsVisibleAtZoom(
        catalog: _catalog,
        zoom: camera.zoom,
      ))
        if (bounds.contains(LatLng(label.latitude, label.longitude))) label,
    ];
    final next = declutterPlaceLabels(
      candidates: candidates,
      boundsOf: (label) => _labelBounds(camera, label),
    );
    if (!_sameLabels(next, _visible)) {
      setState(() => _visible = next);
    }
  }

  @override
  void dispose() {
    _debounceTimer?.cancel();
    _events?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_visible.isEmpty) {
      return const SizedBox.shrink();
    }
    final palette = MapPalette.of(context);
    return IgnorePointer(
      child: MarkerLayer(
        markers: [
          for (final label in _visible)
            Marker(
              point: LatLng(label.latitude, label.longitude),
              width: _labelSize(label).width,
              height: _labelSize(label).height,
              alignment: Alignment.center,
              child: CustomPaint(
                painter: _PlaceLabelPainter(
                  text: label.name,
                  style: _textStyleFor(label).copyWith(color: palette.label),
                  haloColor: palette.labelHalo,
                ),
              ),
            ),
        ],
      ),
    );
  }

  Rect _labelBounds(MapCamera camera, PlaceLabel label) {
    final center = camera.latLngToScreenOffset(
      LatLng(label.latitude, label.longitude),
    );
    final size = _labelSize(label);
    return Rect.fromCenter(
      center: center,
      width: size.width,
      height: size.height,
    );
  }

  Size _labelSize(PlaceLabel label) {
    final painter = TextPainter(
      text: TextSpan(text: label.name, style: _textStyleFor(label)),
      textDirection: TextDirection.ltr,
      maxLines: 2,
    )..layout(maxWidth: 140);
    final size = Size(painter.width + 10, painter.height + 6);
    painter.dispose();
    return size;
  }

  TextStyle _textStyleFor(PlaceLabel label) {
    final size = switch (label.adminLevel) {
      <= 1 => 13.0,
      2 => 12.0,
      _ => 11.0,
    };
    return TextStyle(
      fontSize: size,
      height: 1.1,
      fontWeight: label.adminLevel <= 1 ? FontWeight.w600 : FontWeight.w500,
    );
  }
}

bool _sameLabels(List<PlaceLabel> left, List<PlaceLabel> right) {
  if (left.length != right.length) {
    return false;
  }
  for (var index = 0; index < left.length; index++) {
    if (!identical(left[index], right[index]) &&
        (left[index].name != right[index].name ||
            left[index].longitude != right[index].longitude ||
            left[index].latitude != right[index].latitude)) {
      return false;
    }
  }
  return true;
}

class _PlaceLabelPainter extends CustomPainter {
  const _PlaceLabelPainter({
    required this.text,
    required this.style,
    required this.haloColor,
  });

  final String text;
  final TextStyle style;
  final Color haloColor;

  @override
  void paint(Canvas canvas, Size size) {
    final fill = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
      maxLines: 2,
      ellipsis: '…',
    )..layout(maxWidth: size.width);
    final halo = TextPainter(
      text: TextSpan(
        text: text,
        style: style.copyWith(
          foreground: Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = 3.2
            ..color = haloColor,
        ),
      ),
      textDirection: TextDirection.ltr,
      maxLines: 2,
      ellipsis: '…',
    )..layout(maxWidth: size.width);
    final offset = Offset(
      (size.width - fill.width) / 2,
      (size.height - fill.height) / 2,
    );
    halo.paint(canvas, offset);
    fill.paint(canvas, offset);
    halo.dispose();
    fill.dispose();
  }

  @override
  bool shouldRepaint(covariant _PlaceLabelPainter oldDelegate) {
    return oldDelegate.text != text ||
        oldDelegate.style != style ||
        oldDelegate.haloColor != haloColor;
  }
}
