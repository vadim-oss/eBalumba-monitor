/**
 * Generates the fictional country Arcadia and writes:
 *
 *   ebalumba-back/seeds/regions.geo.json                    region seed
 *   ebalumba-front/assets/map/arcadia_outline.geojson       country outline
 *   ebalumba-front/assets/map/arcadia_place_labels.json     map labels
 *
 * Run with `npm run seeds:generate`. Output is deterministic (seeded PRNG),
 * so running it twice produces byte-identical files; the outputs are
 * committed and a spec fails when they drift from the generator.
 * The region code scheme is documented on `toCode` in `world/build-world.ts`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildWorld, serializeWorld } from './world/build-world';

export interface WorldOutputPaths {
  regions: string;
  outline: string;
  placeLabels: string;
}

export function defaultOutputPaths(
  backendRoot: string = resolve(__dirname, '..'),
): WorldOutputPaths {
  const frontendMap = resolve(
    backendRoot,
    '..',
    'ebalumba-front',
    'assets',
    'map',
  );
  return {
    regions: resolve(backendRoot, 'seeds', 'regions.geo.json'),
    outline: resolve(frontendMap, 'arcadia_outline.geojson'),
    placeLabels: resolve(frontendMap, 'arcadia_place_labels.json'),
  };
}

export function writeWorld(paths: WorldOutputPaths): {
  regions: number;
  labels: number;
} {
  const world = buildWorld();
  const serialized = serializeWorld(world);
  const files: Array<[string, string]> = [
    [paths.regions, serialized.regionsGeoJson],
    [paths.outline, serialized.outlineGeoJson],
    [paths.placeLabels, serialized.placeLabelsJson],
  ];
  for (const [path, content] of files) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
  return { regions: world.regions.length, labels: world.labels.length };
}

if (require.main === module) {
  const paths = defaultOutputPaths();
  const summary = writeWorld(paths);
  console.log(
    `Arcadia generated: ${summary.regions} regions -> ${paths.regions}; ${summary.labels} labels -> ${paths.placeLabels}`,
  );
}
