import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/map/domain/map_frame.dart';
import 'package:ebalumba_front/features/map/presentation/map_palette.dart';
import 'package:ebalumba_front/features/map/presentation/place_labels_layer.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster_marker.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_catalog.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_relevance.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';

/// Region polygons over the country outline on a plain, theme-coloured
/// background; no base map imagery is loaded.
class RegionMap extends StatefulWidget {
  const RegionMap({
    super.key,
    required this.regions,
    this.countryOutline,
    this.officialFills = const [],
    this.officialCatalog = const {},
    this.selectedId,
    this.clusters = const [],
    this.onRegionTap,
    this.fitBounds,
    this.fitTerritoryId,
    this.unalertedFillIds = const {},
  });

  final List<AdminRegion> regions;

  /// Drawn underneath the regions; also frames the camera when [fitBounds]
  /// is null.
  final GeoJsonPolygonGeometry? countryOutline;
  final List<OfficialAlertFill> officialFills;
  final OfficialAlertCatalog officialCatalog;
  final String? selectedId;
  final List<ThreatCluster> clusters;
  final ValueChanged<AdminRegion>? onRegionTap;
  final GeoBounds? fitBounds;
  final String? fitTerritoryId;

  /// Regions drawn with the default blue while no official alert paints
  /// them; every other region without an alert stays unfilled.
  final Set<String> unalertedFillIds;

  @override
  State<RegionMap> createState() => _RegionMapState();
}

class _RegionMapState extends State<RegionMap> {
  final MapController _controller = MapController();
  bool _mapReady = false;
  bool _fitScheduled = false;
  GeoBounds? _pendingFitBounds;

  @override
  void didUpdateWidget(covariant RegionMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    final nextBounds = widget.fitBounds;
    if (nextBounds != null &&
        shouldRefitMap(
          previousTerritoryId: oldWidget.fitTerritoryId,
          nextTerritoryId: widget.fitTerritoryId,
          previousRegions: oldWidget.regions,
          nextRegions: widget.regions,
        )) {
      _scheduleFit(nextBounds);
    }
  }

  void _scheduleFit(GeoBounds bounds) {
    _pendingFitBounds = bounds;
    if (!_mapReady || _fitScheduled) {
      return;
    }
    _fitScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _fitScheduled = false;
      final pending = _pendingFitBounds;
      if (!mounted || !_mapReady || pending == null) {
        return;
      }
      _pendingFitBounds = null;
      _controller.fitCamera(
        CameraFit.bounds(
          bounds: _toLatLngBounds(pending),
          padding: const EdgeInsets.all(24),
        ),
      );
    });
  }

  Color? _fillFor(AdminRegion region) {
    return regionPolygonFill(
      alert: _officialFillFor(region),
      parentAlert: _officialFillFor(_parentOf(region)),
      selected: region.id == widget.selectedId,
      fillUnalerted: widget.unalertedFillIds.contains(region.id),
    );
  }

  OfficialAlertFill? _officialFillFor(AdminRegion? region) {
    if (region == null) {
      return null;
    }
    return highestPriorityOfficialFill(
      widget.officialFills,
      region.id,
      catalog: widget.officialCatalog,
      includeOverviewState: includeOverviewStateFill(
        region: region,
        mapRegions: widget.regions,
      ),
    );
  }

  AdminRegion? _parentOf(AdminRegion region) {
    final parentId = region.parentId;
    if (parentId == null || parentId.isEmpty) {
      return null;
    }
    for (final item in widget.regions) {
      if (item.id == parentId) {
        return item;
      }
    }
    return null;
  }

  void _handleTap(TapPosition _, LatLng point) {
    AdminRegion? hit;
    for (final region in widget.regions) {
      if (!region.contains(point)) {
        continue;
      }
      if (hit == null || _isMoreSpecificMapRegion(region, hit)) {
        hit = region;
      }
    }
    if (hit != null) {
      widget.onRegionTap?.call(hit);
    }
  }

  GeoBounds? _initialBounds() {
    final outline = widget.countryOutline;
    return widget.fitBounds ??
        outline?.bounds() ??
        combinedRegionBounds(widget.regions);
  }

  @override
  Widget build(BuildContext context) {
    final palette = MapPalette.of(context);
    final outline = widget.countryOutline;
    final initialBounds = _initialBounds();
    final polygons = <Polygon>[];
    for (final region in widget.regions) {
      final geometry = region.geometry;
      if (geometry == null) {
        continue;
      }
      final fill = _fillFor(region);
      final selected = region.id == widget.selectedId;
      for (final polygon in geometry.polygons) {
        polygons.add(
          Polygon(
            points: polygon.outer,
            holePointsList: polygon.holes.isEmpty ? null : polygon.holes,
            color: fill,
            borderColor: selected
                ? palette.selectedBorder
                : palette.regionBorder,
            borderStrokeWidth: selected ? 2.4 : 1,
          ),
        );
      }
    }

    return FlutterMap(
      mapController: _controller,
      options: MapOptions(
        backgroundColor: palette.background,
        initialCenter: initialBounds == null
            ? const LatLng(0, 0)
            : boundsCenter(initialBounds),
        initialZoom: 5.4,
        minZoom: 4.8,
        maxZoom: 12,
        onMapReady: () {
          _mapReady = true;
          final pending = _pendingFitBounds;
          if (pending != null) {
            _scheduleFit(pending);
          }
        },
        onTap: widget.onRegionTap == null ? null : _handleTap,
        initialCameraFit: initialBounds == null
            ? null
            : CameraFit.bounds(
                bounds: _toLatLngBounds(initialBounds),
                padding: EdgeInsets.all(widget.fitBounds == null ? 16 : 24),
              ),
      ),
      children: [
        if (outline != null)
          PolygonLayer(polygons: countryOutlinePolygons(outline, palette)),
        PolygonLayer(polygons: polygons),
        if (showPlaceLabelsForRegions(widget.regions)) const PlaceLabelsLayer(),
        if (widget.clusters.isNotEmpty)
          MarkerLayer(
            markers: [
              for (final cluster in widget.clusters)
                Marker(
                  point: cluster.point,
                  width: threatClusterMarkerSizeFor(
                    cluster.events.length,
                  ).width,
                  height: threatClusterMarkerSizeFor(
                    cluster.events.length,
                  ).height,
                  alignment: Alignment.center,
                  child: ThreatClusterMarker(events: cluster.events),
                ),
            ],
          ),
      ],
    );
  }
}

LatLngBounds _toLatLngBounds(GeoBounds bounds) {
  return LatLngBounds(bounds.southWest, bounds.northEast);
}

/// The country as land underneath the region polygons, so regions without a
/// fill still read as part of the country and the coastline stays visible.
List<Polygon> countryOutlinePolygons(
  GeoJsonPolygonGeometry outline,
  MapPalette palette,
) {
  return [
    for (final polygon in outline.polygons)
      Polygon(
        points: polygon.outer,
        holePointsList: polygon.holes.isEmpty ? null : polygon.holes,
        color: palette.land,
        borderColor: palette.coastline,
        borderStrokeWidth: 1.5,
      ),
  ];
}

/// Camera should refit only when the displayed territory changes, not when
/// markers or official-alert fills update on the same regions.
bool sameMapTerritory(List<AdminRegion> previous, List<AdminRegion> next) {
  if (identical(previous, next)) {
    return true;
  }
  if (previous.length != next.length) {
    return false;
  }
  for (var index = 0; index < previous.length; index++) {
    if (previous[index].id != next[index].id) {
      return false;
    }
  }
  return true;
}

bool shouldRefitMap({
  required String? previousTerritoryId,
  required String? nextTerritoryId,
  required List<AdminRegion> previousRegions,
  required List<AdminRegion> nextRegions,
}) {
  if (previousTerritoryId != nextTerritoryId) {
    return true;
  }
  if (nextTerritoryId != null) {
    return false;
  }
  return !sameMapTerritory(previousRegions, nextRegions);
}

/// Shared Home/Settings map: all state outlines, official fills everywhere,
/// and default blue only on communities of the selected state.
class TerritoryMap extends ConsumerWidget {
  const TerritoryMap({
    super.key,
    required this.states,
    this.communities = const [],
    this.selectedStateId,
    this.selectedCommunityId,
    this.officialFills = const [],
    this.officialCatalog = const {},
    this.clusters = const [],
    this.fitBounds,
    this.onRegionTap,
  });

  final List<AdminRegion> states;
  final List<AdminRegion> communities;
  final String? selectedStateId;
  final String? selectedCommunityId;
  final List<OfficialAlertFill> officialFills;
  final OfficialAlertCatalog officialCatalog;
  final List<ThreatCluster> clusters;
  final GeoBounds? fitBounds;
  final ValueChanged<AdminRegion>? onRegionTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return RegionMap(
      countryOutline: ref.watch(countryOutlineProvider).valueOrNull,
      regions: territoryMapRegions(states: states, communities: communities),
      officialFills: officialFills,
      officialCatalog: officialCatalog,
      selectedId: selectedCommunityId ?? selectedStateId,
      unalertedFillIds: territoryUnalertedFillIds(communities),
      clusters: clusters,
      fitBounds: fitBounds,
      fitTerritoryId: selectedStateId,
      onRegionTap: onRegionTap,
    );
  }
}

bool showPlaceLabelsForRegions(List<AdminRegion> regions) {
  return regions.any(regionHasUsableGeometry);
}

List<AdminRegion> territoryMapRegions({
  required List<AdminRegion> states,
  List<AdminRegion> communities = const [],
}) {
  return [...states, ...communities];
}

Set<String> territoryUnalertedFillIds(List<AdminRegion> communities) {
  return {for (final community in communities) community.id};
}

/// Overview-state tint is only for state outlines. Once a state's communities
/// are on the map, community/district alerts paint those polygons directly.
bool includeOverviewStateFill({
  required AdminRegion region,
  required List<AdminRegion> mapRegions,
}) {
  if (!region.isState) {
    return true;
  }
  for (final item in mapRegions) {
    if (item.isCommunity && item.parentId == region.id) {
      return false;
    }
  }
  return true;
}

bool _isMoreSpecificMapRegion(AdminRegion candidate, AdminRegion current) {
  return candidate.isCommunity && current.isState;
}

Color? regionPolygonFill({
  OfficialAlertFill? alert,
  OfficialAlertFill? parentAlert,
  bool selected = false,
  bool fillUnalerted = true,
}) {
  if (alert != null) {
    return parseHexColor(
      alert.fillColorHex,
    ).withValues(alpha: selected ? 0.72 : 0.48);
  }
  // Parent state already has official paint — skip default blue so it does
  // not mix into purple/grey. Community borders still draw.
  if (!fillUnalerted || parentAlert != null) {
    return null;
  }
  return Color(selected ? 0xAA2E86C1 : 0x552E86C1);
}
