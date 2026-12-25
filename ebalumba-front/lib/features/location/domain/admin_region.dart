import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/domain/community_label.dart';
import 'package:latlong2/latlong.dart';

/// `type` of a state in `GET /regions`.
const regionTypeState = 'STATE';

/// `type` of a community in `GET /regions/{stateId}/children`.
const regionTypeCommunity = 'COMMUNITY';

class AdminRegion {
  const AdminRegion({
    required this.id,
    required this.name,
    required this.type,
    this.parentId,
    this.threatCoverageParentId,
    this.centerName,
    this.geometry,
    this.center,
  });

  final String id;
  final String name;
  final String type;
  final String? parentId;

  /// The state whose threats this one also shows on the map (a city state
  /// pointing at the state around it).
  final String? threatCoverageParentId;

  /// Name of the community centre settlement (COMMUNITY only).
  final String? centerName;
  final GeoJsonPolygonGeometry? geometry;
  final LatLng? center;

  bool get isState => type.toUpperCase() == regionTypeState;

  bool get isCommunity => type.toUpperCase() == regionTypeCommunity;

  String get displayName {
    if (!isCommunity) {
      return name;
    }
    return communityLabel(community: name, center: centerName);
  }

  bool contains(LatLng point) => geometry?.contains(point) ?? false;

  factory AdminRegion.fromJson(Map<String, dynamic> json) {
    return AdminRegion(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      type: json['type']?.toString() ?? '',
      parentId: json['parentId']?.toString(),
      threatCoverageParentId: json['threatCoverageParentId']?.toString(),
      centerName: json['centerName']?.toString(),
      geometry: GeoJsonPolygonGeometry.tryParse(json['geometry']),
      center: parseGeoJsonPoint(json['center']),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'name': name,
      'type': type,
      'parentId': parentId,
      'threatCoverageParentId': threatCoverageParentId,
      'centerName': centerName,
      'geometry': _geometryToJson(),
      'center': center == null
          ? null
          : {
              'type': 'Point',
              'coordinates': [center!.longitude, center!.latitude],
            },
    };
  }

  Object? _geometryToJson() {
    if (geometry == null) {
      return null;
    }
    if (geometry!.polygons.length == 1) {
      return {
        'type': 'Polygon',
        'coordinates': _polygonToJson(geometry!.polygons.first),
      };
    }
    return {
      'type': 'MultiPolygon',
      'coordinates': geometry!.polygons
          .map(_polygonToJson)
          .toList(growable: false),
    };
  }
}

class RegionCatalog {
  const RegionCatalog({required this.version, required this.items});

  final String version;
  final List<AdminRegion> items;

  factory RegionCatalog.fromJson(Map<String, dynamic> json) {
    final items = (json['items'] as List? ?? [])
        .whereType<Map>()
        .map((item) => AdminRegion.fromJson(Map<String, dynamic>.from(item)))
        .where((region) => region.id.isNotEmpty)
        .toList();
    return RegionCatalog(
      version: json['version']?.toString() ?? '',
      items: items,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'version': version,
      'items': items.map((item) => item.toJson()).toList(),
    };
  }
}

List<List<List<double>>> _polygonToJson(GeoJsonPolygon polygon) {
  return [
    polygon.outer.map(_lngLat).toList(),
    ...polygon.holes.map((hole) => hole.map(_lngLat).toList()),
  ];
}

List<double> _lngLat(LatLng point) => [point.longitude, point.latitude];
