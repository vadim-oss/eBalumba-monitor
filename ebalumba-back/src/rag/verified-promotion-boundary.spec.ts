import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Every transition to VERIFIED goes through
 * RagExperiencePromotionRepository.assignVerifiedLocked (integrity validation).
 * This test fails when production code writes a quality status anywhere else.
 * It looks for writes only (assignments, persisted object literals, SQL SET),
 * never for comparisons such as `row.qualityStatus === RagQualityStatus.VERIFIED`.
 */

const SRC = join(__dirname, '..');
const REPOSITORY = 'rag/rag-experience.promotion.repository.ts';
/** Bodies allowed to assign a non-literal or VERIFIED quality. */
const GUARDED_BODIES = [
  'private assignVerifiedLocked(',
  'function assignNonVerifiedQuality(',
];
/** In-memory objects that are never persisted. */
const VERIFIED_LITERAL_ALLOWLIST: Record<string, string> = {
  'rag/dataset/eval-query.ts': 'offline eval builds in-memory VERIFIED hits',
  'rag/maintenance/fixtures/audit-rows.ts':
    'test fixture of in-memory audit rows',
};
const SAFE_QUALITY = /^RagQualityStatus\.(CANDIDATE|REJECTED)$/;

interface Finding {
  file: string;
  rule: string;
  snippet: string;
}

export function qualityWriteFindings(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  const guarded =
    file === REPOSITORY
      ? guardedRanges(source)
      : ([] as Array<[number, number]>);
  const insideGuard = (index: number) =>
    guarded.some(([start, end]) => index >= start && index < end);

  // `= :param` is a QueryBuilder condition inside a string, not an assignment.
  for (const match of source.matchAll(
    /\.qualityStatus\s*=(?!=)(?!\s*:)\s*([^;\n]+)/g,
  )) {
    const value = (match[1] ?? '').trim();
    if (SAFE_QUALITY.test(value) || insideGuard(match.index ?? 0)) {
      continue;
    }
    findings.push({ file, rule: 'assignment', snippet: match[0] });
  }
  if (!VERIFIED_LITERAL_ALLOWLIST[file]) {
    for (const match of source.matchAll(
      /qualityStatus\s*:\s*(RagQualityStatus\.VERIFIED|['"]VERIFIED['"])/g,
    )) {
      findings.push({ file, rule: 'verified literal', snippet: match[0] });
    }
  }
  for (const call of persistenceCallArguments(source)) {
    for (const match of call.matchAll(/qualityStatus\s*:\s*([^,}\n]+)/g)) {
      const value = (match[1] ?? '').trim();
      if (!SAFE_QUALITY.test(value)) {
        findings.push({ file, rule: 'persisted object', snippet: match[0] });
      }
    }
  }
  for (const match of source.matchAll(/\bSET\b[^`;]*?\bquality_status\s*=/gi)) {
    findings.push({ file, rule: 'sql update', snippet: match[0] });
  }
  return findings;
}

/** Text ranges of the guarded function bodies in the repository. */
function guardedRanges(source: string): Array<[number, number]> {
  return GUARDED_BODIES.flatMap((signature) => {
    const start = source.indexOf(signature);
    if (start < 0) {
      return [];
    }
    const open = source.indexOf('{', source.indexOf(')', start));
    return [[start, matchingBrace(source, open)]];
  });
}

/** Argument text of TypeORM calls that persist a given object. */
function persistenceCallArguments(source: string): string[] {
  const calls: string[] = [];
  for (const match of source.matchAll(
    /\.(update|insert|upsert|create|set)\(/g,
  )) {
    const open = (match.index ?? 0) + match[0].length - 1;
    calls.push(source.slice(open, matchingParen(source, open)));
  }
  return calls;
}

function matchingBrace(source: string, open: number): number {
  return matchingPair(source, open, '{', '}');
}

function matchingParen(source: string, open: number): number {
  return matchingPair(source, open, '(', ')');
}

function matchingPair(
  source: string,
  open: number,
  left: string,
  right: string,
): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === left) {
      depth += 1;
    } else if (source[index] === right) {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return source.length;
}

function productionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return productionFiles(path);
    }
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('VERIFIED promotion boundary', () => {
  it('writes a quality status only through the guarded repository helpers', () => {
    const findings = productionFiles(SRC).flatMap((path) =>
      qualityWriteFindings(
        relative(SRC, path).split(sep).join('/'),
        readFileSync(path, 'utf8'),
      ),
    );

    expect(findings).toEqual([]);
  });

  it('has the guarded helpers it relies on', () => {
    const repository = readFileSync(join(SRC, REPOSITORY), 'utf8');

    for (const signature of GUARDED_BODIES) {
      expect(repository).toContain(signature);
    }
    expect(guardedRanges(repository)).toHaveLength(GUARDED_BODIES.length);
  });

  it.each([
    [
      'a direct VERIFIED assignment',
      'row.qualityStatus = RagQualityStatus.VERIFIED;',
      'assignment',
    ],
    ['a variable assignment', 'row.qualityStatus = next;', 'assignment'],
    [
      'a VERIFIED object literal',
      'const x = { qualityStatus: RagQualityStatus.VERIFIED };',
      'verified literal',
    ],
    [
      'a persisted variable status',
      'repo.update(id, { qualityStatus: status });',
      'persisted object',
    ],
    [
      'an SQL update',
      'q(`UPDATE rag_experiences SET quality_status = $1`);',
      'sql update',
    ],
    [
      'a QueryBuilder set',
      'qb.update(RagExperience).set({ qualityStatus: next });',
      'persisted object',
    ],
  ])('detects %s', (_, snippet, rule) => {
    expect(qualityWriteFindings('rag/other.ts', snippet)).toEqual([
      expect.objectContaining({ rule }),
    ]);
  });

  it.each([
    ['a comparison', 'if (row.qualityStatus === RagQualityStatus.VERIFIED) {}'],
    ['a demotion literal', 'row.qualityStatus = RagQualityStatus.REJECTED;'],
    [
      'a persisted CANDIDATE',
      'repo.update(id, { qualityStatus: RagQualityStatus.CANDIDATE });',
    ],
    ['an SQL read', 'q(`SELECT 1 FROM e WHERE e.quality_status = $2`);'],
    [
      'a QueryBuilder condition',
      "qb.andWhere('experience.qualityStatus = :qualityStatus', {});",
    ],
  ])('ignores %s', (_, snippet) => {
    expect(qualityWriteFindings('rag/other.ts', snippet)).toEqual([]);
  });
});
