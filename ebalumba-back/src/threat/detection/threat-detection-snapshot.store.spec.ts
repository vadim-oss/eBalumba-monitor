import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

const SRC_DIR = join(__dirname, '..', '..');
const WRITER = 'threat/detection/threat-detection-rule-registry.service.ts';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('threat detection snapshot store', () => {
  it('is written only by ThreatDetectionRuleRegistry', () => {
    const writers = sourceFiles(SRC_DIR)
      .filter((path) =>
        /\b(set|reset)ActiveThreatDetectionSnapshot\(/.test(
          readFileSync(path, 'utf8'),
        ),
      )
      .map((path) => relative(SRC_DIR, path).split(sep).join('/'))
      .filter((path) => !path.endsWith('threat-detection-snapshot.store.ts'));

    expect(writers).toEqual([WRITER]);
  });
});
