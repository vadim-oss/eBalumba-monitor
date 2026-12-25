import {
  closeRing,
  GridCell,
  GridVertex,
  Position,
  Random,
  roundTo,
  traceCellBoundary,
} from './geometry';
import { CellRect, LATTICE, SplitAxis } from './world-spec';

/** Jittered vertex lattice shared by every polygon of the world. */
export class Lattice {
  private readonly vertices: Position[][] = [];

  constructor(random: Random) {
    for (let row = 0; row <= LATTICE.rows; row += 1) {
      const line: Position[] = [];
      for (let column = 0; column <= LATTICE.columns; column += 1) {
        const dx = (random() * 2 - 1) * LATTICE.jitter;
        const dy = (random() * 2 - 1) * LATTICE.jitter;
        line.push([
          roundTo(
            LATTICE.west + (column + dx) * LATTICE.cellLon,
            LATTICE.precision,
          ),
          roundTo(
            LATTICE.north - (row + dy) * LATTICE.cellLat,
            LATTICE.precision,
          ),
        ]);
      }
      this.vertices.push(line);
    }
  }

  position(vertex: GridVertex): Position {
    return this.vertices[vertex.row][vertex.column];
  }

  ring(cells: readonly GridCell[]): Position[] {
    return closeRing(traceCellBoundary(cells).map((v) => this.position(v)));
  }

  /** Bilinear point inside a cell; u runs west->east, v north->south. */
  pointInCell(cell: GridCell, u: number, v: number): Position {
    const nw = this.position(cell);
    const ne = this.position({ column: cell.column + 1, row: cell.row });
    const sw = this.position({ column: cell.column, row: cell.row + 1 });
    const se = this.position({ column: cell.column + 1, row: cell.row + 1 });
    const mix = (axis: 0 | 1): number =>
      (1 - u) * (1 - v) * nw[axis] +
      u * (1 - v) * ne[axis] +
      (1 - u) * v * sw[axis] +
      u * v * se[axis];
    return [
      roundTo(mix(0), LATTICE.precision),
      roundTo(mix(1), LATTICE.precision),
    ];
  }
}

export function rectCells(rect: CellRect): GridCell[] {
  const cells: GridCell[] = [];
  for (let row = rect.row; row < rect.row + rect.rows; row += 1) {
    for (
      let column = rect.column;
      column < rect.column + rect.columns;
      column += 1
    ) {
      cells.push({ column, row });
    }
  }
  return cells;
}

/** Splits a rectangle into three strips; larger strips come first. */
export function splitRect(
  rect: CellRect,
  axis: SplitAxis,
): [CellRect, CellRect, CellRect] {
  const total = axis === 'columns' ? rect.columns : rect.rows;
  if (total < 3) throw new Error(`Cannot split ${total} cells into three`);
  const base = Math.floor(total / 3);
  const sizes = [0, 1, 2].map((i) => base + (i < total % 3 ? 1 : 0));
  let offset = 0;
  const parts = sizes.map((size) => {
    const part: CellRect =
      axis === 'columns'
        ? { ...rect, column: rect.column + offset, columns: size }
        : { ...rect, row: rect.row + offset, rows: size };
    offset += size;
    return part;
  });
  return [parts[0], parts[1], parts[2]];
}

export const otherAxis = (axis: SplitAxis): SplitAxis =>
  axis === 'columns' ? 'rows' : 'columns';
