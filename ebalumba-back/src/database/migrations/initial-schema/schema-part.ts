/**
 * One slice of the initial schema, grouped by owning module. `up` runs in
 * order; `down` undoes exactly what `up` created, in reverse dependency order
 * (dropping a table also drops its indexes and constraints).
 */
export interface SchemaPart {
  readonly name: string;
  readonly up: readonly string[];
  readonly down: readonly string[];
}
