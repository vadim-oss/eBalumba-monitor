import {
  GeoJsonGeometry,
  GeoJsonPoint,
  GeoJsonPolygon,
} from '../../geo/geojson.types';

/** Centre of the bounding box of a polygon or multipolygon. */
export function computeGeometryCenter(geometry: GeoJsonGeometry): GeoJsonPoint {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  const visitPolygon = (polygon: GeoJsonPolygon['coordinates']) => {
    for (const ring of polygon) {
      for (const [lon, lat] of ring) {
        minLon = Math.min(minLon, lon);
        maxLon = Math.max(maxLon, lon);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      }
    }
  };

  if (geometry.type === 'Polygon') {
    visitPolygon(geometry.coordinates);
  } else {
    for (const polygon of geometry.coordinates) {
      visitPolygon(polygon);
    }
  }

  if (!Number.isFinite(minLon)) {
    return { type: 'Point', coordinates: [0, 0] };
  }

  return {
    type: 'Point',
    coordinates: [(minLon + maxLon) / 2, (minLat + maxLat) / 2],
  };
}
