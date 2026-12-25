import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { getMetadataArgsStorage } from 'typeorm';
import { DATABASE_ENTITIES } from './database-entities';

const SRC = join(__dirname, '..');

function entityFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return entityFiles(path);
    }
    return name.endsWith('.entity.ts') ? [path] : [];
  });
}

describe('DATABASE_ENTITIES', () => {
  it('lists the class of every *.entity.ts file', () => {
    const declared = entityFiles(SRC)
      .map((path) => readFileSync(path, 'utf8'))
      .filter((source) => source.includes('@Entity('))
      .flatMap((source) =>
        [...source.matchAll(/^export class (\w+)/gm)].map((match) => match[1]),
      )
      .sort();

    expect(DATABASE_ENTITIES.map((entity) => entity.name).sort()).toEqual(
      declared,
    );
  });

  it('lists only classes decorated with @Entity', () => {
    const tables = new Set<unknown>(
      getMetadataArgsStorage().tables.map((table) => table.target),
    );

    for (const entity of DATABASE_ENTITIES) {
      expect({ entity: entity.name, table: tables.has(entity) }).toEqual({
        entity: entity.name,
        table: true,
      });
    }
  });
});
