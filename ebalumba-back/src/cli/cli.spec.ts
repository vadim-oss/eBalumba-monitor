import { readFileSync } from 'fs';
import { join } from 'path';
import { BACKEND_ROOT } from '../common/backend-root';
import { CLI_COMMANDS } from './cli';

const ENTRY = 'ts-node src/cli/cli.ts';

function npmScripts(): Record<string, string> {
  const pkg = JSON.parse(
    readFileSync(join(BACKEND_ROOT, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string> };
  return pkg.scripts;
}

describe('CLI_COMMANDS', () => {
  it('has a description and usage for every command', () => {
    for (const command of Object.values(CLI_COMMANDS)) {
      expect(command.describe().length).toBeGreaterThan(0);
      expect(typeof command.usage()).toBe('string');
    }
  });

  it('is reachable through `npm run cli` and one alias script per command', () => {
    const scripts = npmScripts();
    expect(scripts.cli).toBe(ENTRY);
    for (const name of Object.keys(CLI_COMMANDS)) {
      expect(scripts[name]).toBe(`${ENTRY} ${name}`);
    }
  });

  it('has no alias script pointing at an unknown command', () => {
    const aliased = Object.values(npmScripts())
      .filter((script) => script.startsWith(`${ENTRY} `))
      .map((script) => script.slice(ENTRY.length + 1));
    expect(aliased.filter((name) => !(name in CLI_COMMANDS))).toEqual([]);
  });
});
