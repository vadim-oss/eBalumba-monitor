/**
 * Small, dependency-free planar geometry used by the world generator and its
 * tests. Coordinates are `[lon, lat]`; rings follow GeoJSON (RFC 7946):
 * closed (first point repeated last) and counter-clockwise for exterior rings.
 */

export type Position = readonly [number, number];
export type Ring = readonly Position[];

/** Grid cell addressed by lattice column and row (row 0 is the north edge). */
export interface GridCell {
  readonly column: number;
  readonly row: number;
}

/** Lattice vertex; cell (c, r) has corners (c, r) .. (c + 1, r + 1). */
export interface GridVertex {
  readonly column: number;
  readonly row: number;
}

/** Seeded PRNG (mulberry32): same seed, same sequence, on every platform. */
export type Random = () => number;

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

const vertexKey = (column: number, row: number): string => `${column},${row}`;

/**
 * Directed edges of one cell, counter-clockwise in geographic orientation
 * (rows grow southwards): south-west -> south-east -> north-east -> north-west.
 */
function cellEdges(cell: GridCell): Array<[GridVertex, GridVertex]> {
  const { column: c, row: r } = cell;
  const sw = { column: c, row: r + 1 };
  const se = { column: c + 1, row: r + 1 };
  const ne = { column: c + 1, row: r };
  const nw = { column: c, row: r };
  return [
    [sw, se],
    [se, ne],
    [ne, nw],
    [nw, sw],
  ];
}

/**
 * Traces the outer boundary of a set of cells. Interior edges cancel out
 * because neighbouring cells traverse them in opposite directions. The set
 * must be connected, hole-free and without corner-only contacts, which holds
 * for unions of edge-adjacent rectangles; anything else throws.
 * Returns the vertices counter-clockwise, starting at the north-west-most
 * vertex, without repeating the first vertex.
 */
export function traceCellBoundary(cells: readonly GridCell[]): GridVertex[] {
  const directed = new Set<string>();
  for (const cell of cells) {
    for (const [from, to] of cellEdges(cell)) {
      directed.add(
        `${vertexKey(from.column, from.row)}>${vertexKey(to.column, to.row)}`,
      );
    }
  }
  const next = new Map<string, GridVertex>();
  const vertices = new Map<string, GridVertex>();
  for (const cell of cells) {
    for (const [from, to] of cellEdges(cell)) {
      const fromKey = vertexKey(from.column, from.row);
      const toKey = vertexKey(to.column, to.row);
      if (directed.has(`${toKey}>${fromKey}`)) continue;
      const existing = next.get(fromKey);
      if (existing && vertexKey(existing.column, existing.row) !== toKey) {
        throw new Error(`Cell set touches itself at vertex ${fromKey}`);
      }
      next.set(fromKey, to);
      vertices.set(fromKey, from);
    }
  }
  if (next.size === 0) throw new Error('Cell set is empty');
  const start = [...vertices.values()].sort(
    (a, b) => a.row - b.row || a.column - b.column,
  )[0];
  const ring: GridVertex[] = [];
  let current = start;
  do {
    ring.push(current);
    const following = next.get(vertexKey(current.column, current.row));
    if (!following) throw new Error('Boundary is not closed');
    current = following;
  } while (
    vertexKey(current.column, current.row) !==
    vertexKey(start.column, start.row)
  );
  if (ring.length !== next.size) {
    throw new Error('Cell set has holes or several components');
  }
  return ring;
}

export function closeRing(points: readonly Position[]): Position[] {
  return [...points, points[0]];
}

/** Shoelace area; positive for counter-clockwise rings. */
export function signedArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/** Ray-casting point-in-polygon; points exactly on an edge are unspecified. */
export function isPointInRing(point: Position, ring: Ring): boolean {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function orientation(a: Position, b: Position, c: Position): number {
  const value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.sign(value);
}

/** Proper or touching intersection of two closed segments. */
function segmentsIntersect(
  a: Position,
  b: Position,
  c: Position,
  d: Position,
): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  const onSegment = (p: Position, q: Position, r: Position): boolean =>
    Math.min(p[0], r[0]) <= q[0] &&
    q[0] <= Math.max(p[0], r[0]) &&
    Math.min(p[1], r[1]) <= q[1] &&
    q[1] <= Math.max(p[1], r[1]);
  return (
    (o1 === 0 && onSegment(a, c, b)) ||
    (o2 === 0 && onSegment(a, d, b)) ||
    (o3 === 0 && onSegment(c, a, d)) ||
    (o4 === 0 && onSegment(c, b, d))
  );
}

/** True when no two non-adjacent edges of the closed ring meet. */
export function isSimpleRing(ring: Ring): boolean {
  const edges = ring.length - 1;
  for (let i = 0; i < edges; i += 1) {
    for (let j = i + 1; j < edges; j += 1) {
      const adjacent = j === i + 1 || (i === 0 && j === edges - 1);
      if (adjacent) continue;
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
        return false;
      }
    }
  }
  return true;
}
