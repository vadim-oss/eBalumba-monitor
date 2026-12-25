import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  defaultOutputPaths,
  WorldOutputPaths,
  writeWorld,
} from './generate-world';

const readAll = (paths: WorldOutputPaths): string[] =>
  [paths.regions, paths.outline, paths.placeLabels].map((path) =>
    readFileSync(path, 'utf8').replace(/\r\n/g, '\n'),
  );

describe('generate-world', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'arcadia-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const pathsIn = (subdir: string): WorldOutputPaths => ({
    regions: join(dir, subdir, 'seeds', 'regions.geo.json'),
    outline: join(dir, subdir, 'map', 'arcadia_outline.geojson'),
    placeLabels: join(dir, subdir, 'map', 'arcadia_place_labels.json'),
  });

  it('writes byte-identical files on two runs', () => {
    const first = pathsIn('first');
    const second = pathsIn('second');
    writeWorld(first);
    writeWorld(second);
    expect(readAll(second)).toEqual(readAll(first));
  });

  it('matches the committed seed and map assets (run `npm run seeds:generate` after changes)', () => {
    const fresh = pathsIn('fresh');
    writeWorld(fresh);
    expect(readAll(defaultOutputPaths())).toEqual(readAll(fresh));
  });

  it('writes parseable JSON with the expected shapes', () => {
    const paths = pathsIn('shape');
    const summary = writeWorld(paths);
    const [regions, outline, labels] = readAll(paths).map(
      (text) => JSON.parse(text) as unknown,
    );
    expect(regions).toMatchObject({ type: 'FeatureCollection' });
    expect((regions as { features: unknown[] }).features).toHaveLength(
      summary.regions,
    );
    expect(outline).toMatchObject({
      type: 'FeatureCollection',
      features: [
        { properties: { code: 'ARCADIA' }, geometry: { type: 'Polygon' } },
      ],
    });
    expect(labels).toHaveLength(summary.labels);
  });
});
