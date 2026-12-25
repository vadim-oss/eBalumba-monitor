import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/map/domain/map_layout_limits.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Layout-only split between a map and the content under it.
///
/// The map child stays mounted while the handle is dragged or the panel is
/// collapsed, so a stateful map keeps its camera and markers.
class ResizableMapPanel extends StatefulWidget {
  const ResizableMapPanel({
    super.key,
    required this.map,
    required this.content,
    required this.heightFraction,
    required this.collapsed,
    required this.onHeightFractionEnd,
    required this.onCollapsedChanged,
  });

  final Widget map;
  final Widget content;
  final double heightFraction;
  final bool collapsed;
  final ValueChanged<double> onHeightFractionEnd;
  final ValueChanged<bool> onCollapsedChanged;

  @override
  State<ResizableMapPanel> createState() => _ResizableMapPanelState();
}

class _ResizableMapPanelState extends State<ResizableMapPanel> {
  double? _dragFraction;

  void _toggle() {
    widget.onCollapsedChanged(!widget.collapsed);
  }

  void _nudge(double delta, double availableHeight) {
    final limits = MapHeightLimits.forAvailableHeight(availableHeight);
    final current = _dragFraction ?? widget.heightFraction;
    final next = limits.clamp(current + delta);
    setState(() => _dragFraction = null);
    widget.onHeightFractionEnd(next);
    if (widget.collapsed) {
      widget.onCollapsedChanged(false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    return LayoutBuilder(
      builder: (context, constraints) {
        final available = constraints.maxHeight;
        final limits = MapHeightLimits.forAvailableHeight(available);
        final fraction = limits.clamp(_dragFraction ?? widget.heightFraction);
        final mapExtent = limits.mapExtent(
          availableHeight: available,
          heightFraction: fraction,
          collapsed: _dragFraction == null && widget.collapsed,
        );
        return Column(
          children: [
            AnimatedContainer(
              duration: _dragFraction != null || reduceMotion
                  ? Duration.zero
                  : const Duration(milliseconds: 200),
              curve: Curves.easeOut,
              height: mapExtent,
              width: double.infinity,
              child: widget.map,
            ),
            _MapResizeHandle(
              collapsed: widget.collapsed,
              onToggle: _toggle,
              onDragDelta: (delta) {
                final body = available - MapHeightLimits.handleExtent;
                if (body <= 0) {
                  return;
                }
                final current =
                    _dragFraction ??
                    (widget.collapsed ? limits.minFraction : fraction);
                setState(() {
                  _dragFraction = limits.clamp(current + delta / body);
                });
              },
              onDragEnd: () {
                final next = _dragFraction;
                setState(() => _dragFraction = null);
                if (next == null) {
                  return;
                }
                widget.onHeightFractionEnd(next);
                if (widget.collapsed) {
                  widget.onCollapsedChanged(false);
                }
              },
              onNudge: (delta) => _nudge(delta, available),
            ),
            Expanded(child: widget.content),
          ],
        );
      },
    );
  }
}

class _MapResizeHandle extends StatelessWidget {
  const _MapResizeHandle({
    required this.collapsed,
    required this.onToggle,
    required this.onDragDelta,
    required this.onDragEnd,
    required this.onNudge,
  });

  final bool collapsed;
  final VoidCallback onToggle;
  final ValueChanged<double> onDragDelta;
  final VoidCallback onDragEnd;
  final ValueChanged<double> onNudge;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tooltip = collapsed ? l10n.mapExpandTooltip : l10n.mapCollapseTooltip;
    return Semantics(
      container: true,
      label: l10n.mapHeightLabel,
      slider: true,
      child: Shortcuts(
        shortcuts: const {
          SingleActivator(LogicalKeyboardKey.arrowUp): _NudgeIntent(0.05),
          SingleActivator(LogicalKeyboardKey.arrowDown): _NudgeIntent(-0.05),
        },
        child: Actions(
          actions: {
            _NudgeIntent: CallbackAction<_NudgeIntent>(
              onInvoke: (intent) {
                onNudge(intent.delta);
                return null;
              },
            ),
          },
          child: GestureDetector(
            key: const Key('map-resize-handle'),
            behavior: HitTestBehavior.opaque,
            onVerticalDragUpdate: (details) => onDragDelta(details.delta.dy),
            onVerticalDragEnd: (_) => onDragEnd(),
            child: Tooltip(
              message: l10n.mapResizeHint,
              child: SizedBox(
                height: MapHeightLimits.handleExtent,
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    // Keyboard focus starts here so the arrow keys resize the
                    // map on the desktop target; screen-reader focus is not
                    // moved by it.
                    IconButton(
                      autofocus: true,
                      tooltip: tooltip,
                      onPressed: onToggle,
                      icon: Icon(
                        collapsed ? Icons.arrow_drop_up : Icons.arrow_drop_down,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _NudgeIntent extends Intent {
  const _NudgeIntent(this.delta);

  final double delta;
}
