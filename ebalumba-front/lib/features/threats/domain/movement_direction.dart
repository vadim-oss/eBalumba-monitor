import 'dart:math' as math;

enum MovementDirection {
  north,
  northEast,
  east,
  southEast,
  south,
  southWest,
  west,
  northWest,
}

String movementDirectionApiName(MovementDirection value) {
  switch (value) {
    case MovementDirection.north:
      return 'NORTH';
    case MovementDirection.northEast:
      return 'NORTH_EAST';
    case MovementDirection.east:
      return 'EAST';
    case MovementDirection.southEast:
      return 'SOUTH_EAST';
    case MovementDirection.south:
      return 'SOUTH';
    case MovementDirection.southWest:
      return 'SOUTH_WEST';
    case MovementDirection.west:
      return 'WEST';
    case MovementDirection.northWest:
      return 'NORTH_WEST';
  }
}

MovementDirection? movementDirectionFromString(String? value) {
  switch (value?.toUpperCase()) {
    case 'NORTH':
      return MovementDirection.north;
    case 'NORTH_EAST':
      return MovementDirection.northEast;
    case 'EAST':
      return MovementDirection.east;
    case 'SOUTH_EAST':
      return MovementDirection.southEast;
    case 'SOUTH':
      return MovementDirection.south;
    case 'SOUTH_WEST':
      return MovementDirection.southWest;
    case 'WEST':
      return MovementDirection.west;
    case 'NORTH_WEST':
      return MovementDirection.northWest;
    default:
      return null;
  }
}

/// Map heading arrows point up at NORTH. Angles are clockwise from geographic north.
double movementDirectionRotationRadians(MovementDirection direction) {
  switch (direction) {
    case MovementDirection.north:
      return 0;
    case MovementDirection.northEast:
      return math.pi / 4;
    case MovementDirection.east:
      return math.pi / 2;
    case MovementDirection.southEast:
      return 3 * math.pi / 4;
    case MovementDirection.south:
      return math.pi;
    case MovementDirection.southWest:
      return 5 * math.pi / 4;
    case MovementDirection.west:
      return 3 * math.pi / 2;
    case MovementDirection.northWest:
      return 7 * math.pi / 4;
  }
}
