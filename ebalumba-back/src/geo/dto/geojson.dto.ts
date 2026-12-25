import { ApiProperty } from '@nestjs/swagger';

export class GeoJsonPointDto {
  @ApiProperty({
    enum: ['Point'],
    enumName: 'GeoJsonPointType',
    description: 'GeoJSON geometry type.',
    example: 'Point',
  })
  type: 'Point';

  @ApiProperty({
    type: [Number],
    minItems: 2,
    maxItems: 2,
    description: 'Position as `[longitude, latitude]` (WGS 84).',
    example: [-25.09042, 44.98738],
  })
  coordinates: [number, number];
}

const POSITION = {
  type: 'array',
  items: { type: 'number' },
  minItems: 2,
  maxItems: 2,
} as const;
const RING = { type: 'array', items: POSITION } as const;
const POLYGON = { type: 'array', items: RING } as const;

export class GeoJsonGeometryDto {
  @ApiProperty({
    enum: ['Polygon', 'MultiPolygon'],
    enumName: 'GeoJsonAreaType',
    description: 'GeoJSON geometry type of a region outline.',
    example: 'Polygon',
  })
  type: 'Polygon' | 'MultiPolygon';

  @ApiProperty({
    oneOf: [POLYGON, { type: 'array', items: POLYGON }],
    description:
      'Polygon: linear rings of `[longitude, latitude]` positions, outer ring first; MultiPolygon: a list of such polygons.',
    example: [
      [
        [-25.55193, 45.12619],
        [-25.47357, 44.81242],
        [-24.83424, 44.35661],
        [-24.88905, 44.7],
        [-25.55193, 45.12619],
      ],
    ],
  })
  coordinates: number[][][] | number[][][][];
}
