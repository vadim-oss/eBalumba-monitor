import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:latlong2/latlong.dart';

enum MapDataPhase { loading, ready, recovering, failure }

/// Loaded [states], optional [communities], and whether that geometry can be
/// drawn.
class MapDataState {
  const MapDataState({
    required this.phase,
    this.states = const [],
    this.communities = const [],
    this.contextCommunities = const [],
    this.title,
    this.selectedStateId,
    this.selectedCommunityId,
    this.fitBounds,
    this.error,
  });

  static const initial = MapDataState(phase: MapDataPhase.loading);

  final MapDataPhase phase;
  final List<AdminRegion> states;
  final List<AdminRegion> communities;

  /// Communities of the selected state's coverage parent (the state around
  /// a city state): only to place markers of their events, never for
  /// selection or alert relevance.
  final List<AdminRegion> contextCommunities;

  /// Name of the selected state; null while loading or with no saved state.
  final String? title;
  final String? selectedStateId;
  final String? selectedCommunityId;
  final GeoBounds? fitBounds;
  final Object? error;

  bool get hasUsableGeometry => states.any(regionHasUsableGeometry);

  MapDataState copyWith({
    MapDataPhase? phase,
    Object? error,
    bool clearError = false,
  }) {
    return MapDataState(
      phase: phase ?? this.phase,
      states: states,
      communities: communities,
      contextCommunities: contextCommunities,
      title: title,
      selectedStateId: selectedStateId,
      selectedCommunityId: selectedCommunityId,
      fitBounds: fitBounds,
      error: clearError ? null : error ?? this.error,
    );
  }
}

bool regionHasUsableGeometry(AdminRegion region) {
  final geometry = region.geometry;
  return geometry != null && !geometry.isEmpty;
}

bool catalogHasUsableGeometry(Iterable<AdminRegion> regions) {
  return regions.any(regionHasUsableGeometry);
}

MapDataState mapDataFromCatalogs({
  required RegionCatalog states,
  required List<AdminRegion> communities,
  List<AdminRegion> contextCommunities = const [],
  required String? savedStateId,
  required String? savedCommunityId,
}) {
  String? title;
  AdminRegion? selectedState;
  var fitBounds = combinedRegionBounds(states.items);
  if (savedStateId != null) {
    for (final state in states.items) {
      if (state.id == savedStateId) {
        selectedState = state;
        title = state.displayName;
        fitBounds = state.geometry?.bounds() ?? fitBounds;
        break;
      }
    }
  }
  final parent = coverageParentOf(selectedState, states.items);
  if (selectedState != null && parent != null) {
    // A city state shows its coverage parent around it.
    fitBounds = combinedRegionBounds([selectedState, parent]) ?? fitBounds;
  }
  return MapDataState(
    phase: MapDataPhase.ready,
    states: List<AdminRegion>.unmodifiable(states.items),
    communities: List<AdminRegion>.unmodifiable(communities),
    contextCommunities: List<AdminRegion>.unmodifiable(contextCommunities),
    title: title,
    selectedStateId: selectedState?.id,
    selectedCommunityId: savedCommunityId,
    fitBounds: fitBounds,
  );
}

/// The state whose threats [state] also shows on the map, if loaded.
AdminRegion? coverageParentOf(AdminRegion? state, List<AdminRegion> states) {
  final parentId = state?.threatCoverageParentId;
  if (parentId == null || parentId.isEmpty) {
    return null;
  }
  for (final candidate in states) {
    if (candidate.id == parentId) {
      return candidate;
    }
  }
  return null;
}

GeoBounds? combinedRegionBounds(List<AdminRegion> regions) {
  final points = <LatLng>[];
  for (final region in regions) {
    final bounds = region.geometry?.bounds();
    if (bounds == null) {
      continue;
    }
    points.add(bounds.southWest);
    points.add(bounds.northEast);
  }
  if (points.isEmpty) {
    return null;
  }
  return GeoBounds.fromPoints(points);
}
