import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { BACKEND_ROOT } from '../backend-root';
import { describeWhen } from './describe-when';

const SPEC_FILE = /\.(spec|e2e-spec)\.ts$/;
const RAW_SKIP = /\b(?:describe|it|test)\.skip\b|\bx(?:it|describe|test)\(/;

function specFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' ? [] : specFiles(path);
    }
    return SPEC_FILE.test(name) ? [path] : [];
  });
}

describe('skipped specs', () => {
  it('gate suites only through describeWhen, never with a raw skip', () => {
    const rawSkips = ['src', 'test']
      .flatMap((dir) => specFiles(join(BACKEND_ROOT, dir)))
      .filter((path) => RAW_SKIP.test(readFileSync(path, 'utf8')))
      .map((path) => relative(BACKEND_ROOT, path));
    expect(rawSkips).toEqual([]);
  });
});

describe('describeWhen', () => {
  const calls: string[] = [];
  const body = () => {
    calls.push('body');
    it('runs the suite as written', () => {
      calls.push('case');
    });
  };

  describeWhen(true, 'never shown')('open gate', body);
  describeWhen(false, 'needs X=1')('closed gate', () => {
    calls.push('closed body');
  });

  it('runs the body only when the gate is open', () => {
    expect(calls).toEqual(['body', 'case']);
  });
});
