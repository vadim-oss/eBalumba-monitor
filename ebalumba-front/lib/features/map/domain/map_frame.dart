import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:latlong2/latlong.dart';

LatLng boundsCenter(GeoBounds bounds) {
  return LatLng(
    (bounds.southWest.latitude + bounds.northEast.latitude) / 2,
    (bounds.southWest.longitude + bounds.northEast.longitude) / 2,
  );
}
