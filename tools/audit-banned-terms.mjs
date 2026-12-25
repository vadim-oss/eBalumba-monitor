#!/usr/bin/env node
/**
 * Static audit of the repository text: fails when a banned term appears.
 *
 * Two kinds of rules run on every line:
 *   - readable hygiene rules: letters outside the Latin and Greek scripts
 *     (letters shared by every script, such as `ʼ`, are fine),
 *     work-in-progress markers, words that narrate code history and
 *     container-internal ports outside a compose port mapping;
 *   - a list of names that must not appear, kept as SHA-256 digests in
 *     `audit-banned-terms.digests.json` next to this script, so the list
 *     itself does not spell the names out.
 *
 * Digest matching. Each line is split into atoms: words (letters, marks and
 * digits), single separators (`.`, `/`, `-`, `_`), whitespace runs (one
 * space) and other characters, which no term crosses. A term is the lower
 * case text of one or more consecutive atoms, for example `basic auth`,
 * `t.me/`, `../data` or `some_env_name`. An entry is
 *   { "d": first 16 hex chars of sha256(term), "n": term length,
 *     "match": "exact" | "prefix", "case"?: true, "kind"?: ... }
 * An `exact` entry matches a word, or a run of atoms, equal to the term
 * (with `case`, the term keeps its case and must match it exactly). A
 * `prefix` entry matches a word, or a run of atoms, that starts with the
 * term; inside identifiers every camelCase part is tried as well, so a stem
 * also catches `isStemThing` and `StemThing`. Optional kinds:
 *   "numbered"  the word followed by a space and a number (`word 3`);
 *   "pair"      the word, a space, one slug (`[a-z0-9-]+`), an optional
 *               comma, a space and a word starting with the second term
 *               (`d2`, `n2`);
 *   "allow"     a whole word that is accepted although a prefix entry
 *               matches it (a third-party API name, for example).
 * To add a name, print its entry and append it to the JSON file (add the
 * `kind` fields by hand):
 *   node tools/audit-banned-terms.mjs --digest "<term>" [--prefix | --case]
 * A hit reports the rule category, the digest (never the term) and the line.
 *
 * Files are taken from git (tracked plus untracked, honouring .gitignore),
 * or from a directory walk when git is not available, minus the exclusions
 * below. Binary files are skipped.
 *
 * Usage: node tools/audit-banned-terms.mjs [--path <dir>]... [--summary]
 *        node tools/audit-banned-terms.mjs --digest <term> [--prefix | --case]
 *   --path     limit the audit to these repository-relative folders
 *   --summary  print counts per category and folder instead of every hit
 *   --digest   print the digest entry for a term instead of auditing
 *   --prefix   the entry matches words and runs starting with the term
 *   --case     the entry matches the term in its exact case only
 * Exit code: 0 no hits, 1 hits found, 2 usage error.
 */
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SCRIPT), "..");
const DIGESTS_FILE = join(dirname(SCRIPT), "audit-banned-terms.digests.json");
const repoPath = (full) => relative(ROOT, full).split(sep).join("/");

/**
 * Path segments that are never audited, wherever they occur: dependencies,
 * VCS data, build output and test caches. `.cache` is the gitignored model
 * download cache (same role as `.jest-cache`); it only matters for the
 * directory-walk fallback, because git already omits ignored files.
 */
const EXCLUDED_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".dart_tool",
  ".jest-cache",
  ".cache",
  "coverage",
]);

/**
 * Repository-relative files and folders that are never audited: generated
 * Flutter platform files, this script and its digest list.
 */
const EXCLUDED_PATHS = [
  "ebalumba-front/windows/flutter/ephemeral/",
  repoPath(SCRIPT),
  repoPath(DIGESTS_FILE),
];

const EXCLUDED_FILE_NAMES = new Set(["pubspec.lock", "package-lock.json"]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".icns",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".mp3",
  ".wav",
  ".ogg",
  ".mp4",
  ".jar",
  ".keystore",
  ".jks",
  ".so",
  ".dll",
  ".exe",
  ".pdf",
  ".zip",
  ".gz",
]);

/**
 * Readable rules, matched per line. `allow` lists patterns whose matches are
 * blanked out before the rule runs (accepted uses of an otherwise banned
 * phrase); `allowIn` does the same for named files only.
 */
const PATTERN_RULES = [
  // Greek stays allowed (formulas in the docs use Greek letters), and so do
  // letters shared by all scripts, such as the modifier apostrophe.
  {
    category: "script",
    id: "non-latin",
    pattern:
      /(?!\p{Script=Latin}|\p{Script=Greek}|\p{Script=Common}|\p{Script=Inherited})\p{L}/u,
  },
  ...["TODO", "FIXME", "HACK", "XXX"].map((term) => ({
    category: "work-in-progress",
    id: term,
    pattern: new RegExp(term),
  })),
  ...["legacy", "previously", "temporary", "workaround"].map((term) => ({
    category: "history",
    id: term,
    pattern: new RegExp(term, "i"),
  })),
  {
    category: "history",
    id: "no longer",
    pattern: /no longer/i,
    // The all-clear phrase of the detection rules seed.
    allow: [/no longer a threat/gi],
  },
  // The container-internal ports may appear only as the target of a compose
  // port mapping (`- "127.0.0.1:5433:5432"`); anywhere else they would point
  // at the default host ports, which other software on a developer machine
  // owns.
  ...[":5432", ":6379"].map((term) => ({
    category: "container-port",
    id: term,
    pattern: new RegExp(term),
    allowIn: {
      "docker-compose.yml": [
        new RegExp(`^\\s*- "(?:127\\.0\\.0\\.1:)?\\d+${term}"\\s*$`, "g"),
      ],
    },
  })),
];

const DIGEST_CATEGORY = "listed-name";

const digestCache = new Map();

function digest(term) {
  let value = digestCache.get(term);
  if (value === undefined) {
    value = (
      crypto.hash
        ? crypto.hash("sha256", term, "hex")
        : crypto.createHash("sha256").update(term).digest("hex")
    ).slice(0, 16);
    digestCache.set(term, value);
  }
  return value;
}

function normalizeTerm(term, caseSensitive) {
  const normalized = term.trim().replace(/\s+/g, " ");
  return caseSensitive ? normalized : normalized.toLowerCase();
}

/** Digest entries grouped for lookup; every map is keyed by the digest. */
function loadDigests() {
  const entries = JSON.parse(readFileSync(DIGESTS_FILE, "utf8"));
  const index = {
    exact: new Map(),
    exactCase: new Map(),
    prefix: new Map(),
    numbered: new Map(),
    pair: new Map(),
    allow: new Map(),
    exactLengths: new Set(),
    caseLengths: new Set(),
    prefixLengths: [],
    maxLength: 0,
  };
  const prefixLengths = new Set();
  for (const entry of entries) {
    const key = entry.d;
    if (entry.kind === "allow") {
      index.allow.set(key, entry);
    } else if (entry.kind === "numbered") {
      index.numbered.set(key, entry);
    } else if (entry.kind === "pair") {
      index.pair.set(key, entry);
    } else if (entry.case) {
      index.exactCase.set(key, entry);
      index.caseLengths.add(entry.n);
    } else if (entry.match === "prefix") {
      index.prefix.set(key, entry);
      prefixLengths.add(entry.n);
    } else {
      index.exact.set(key, entry);
      index.exactLengths.add(entry.n);
    }
    index.maxLength = Math.max(index.maxLength, entry.n);
  }
  index.prefixLengths = [...prefixLengths].sort((a, b) => a - b);
  return index;
}

/** The entry of `map` whose term is `text`, if any. */
function has(map, text) {
  const entry = map.get(digest(text));
  return entry !== undefined && entry.n === text.length ? entry : undefined;
}

/**
 * Splits a line into atoms: word, space, separator or barrier. Each atom
 * keeps its original text and the lower-case form used for hashing.
 */
function atomsOf(line) {
  const atoms = [];
  for (const match of line.matchAll(/[\p{L}\p{M}\p{N}]+|\s+|./gu)) {
    const text = match[0];
    let type;
    if (/^[\p{L}\p{M}\p{N}]/u.test(text)) {
      type = "word";
    } else if (/^\s/.test(text)) {
      type = "space";
    } else if ("./-_".includes(text)) {
      type = "sep";
    } else {
      type = "barrier";
    }
    atoms.push({
      type,
      text,
      lower: type === "space" ? " " : text.toLowerCase(),
    });
  }
  return atoms;
}

/** The word itself plus every tail that starts at a camelCase boundary. */
function camelTails(word) {
  const tails = [word.toLowerCase()];
  for (let i = 1; i < word.length; i += 1) {
    const previous = word[i - 1];
    const current = word[i];
    const next = word[i + 1] ?? "";
    const isUpper = (c) => c !== c.toLowerCase();
    const isLower = (c) => c !== c.toUpperCase();
    if (
      isUpper(current) &&
      (isLower(previous) ||
        /\p{N}/u.test(previous) ||
        (isUpper(previous) && isLower(next)))
    ) {
      tails.push(word.slice(i).toLowerCase());
    }
  }
  return tails;
}

function createMatcher(index) {
  const wordCache = new Map();
  const runCache = new Map();

  /** Digest entries matched by one word atom (exact or prefix). */
  function wordHits(word) {
    let hits = wordCache.get(word);
    if (hits) {
      return hits;
    }
    hits = [];
    const lower = word.toLowerCase();
    const exactCase = index.caseLengths.has(word.length)
      ? has(index.exactCase, word)
      : undefined;
    if (exactCase) {
      hits.push(exactCase);
    }
    if (!has(index.allow, lower)) {
      for (const tail of camelTails(word)) {
        if (index.exactLengths.has(tail.length)) {
          const entry = has(index.exact, tail);
          if (entry) {
            hits.push(entry);
          }
        }
        for (const n of index.prefixLengths) {
          if (n > tail.length) {
            break;
          }
          const entry = has(index.prefix, tail.slice(0, n));
          if (entry) {
            hits.push(entry);
          }
        }
      }
    }
    wordCache.set(word, hits);
    return hits;
  }

  /**
   * Digest entries matched by a run of two or more atoms: an exact entry
   * equal to the run, or a prefix entry that ends inside its last atom.
   * `raw` is the run in its original case, `run` the lower-case form.
   */
  function runHits(raw, run, lastAtomStart) {
    const caseEntry = index.caseLengths.has(raw.length)
      ? has(index.exactCase, raw)
      : undefined;
    let hits = runCache.get(run);
    if (!hits) {
      hits = [];
      if (index.exactLengths.has(run.length)) {
        const entry = has(index.exact, run);
        if (entry) {
          hits.push(entry);
        }
      }
      for (const n of index.prefixLengths) {
        if (n > run.length) {
          break;
        }
        if (n > lastAtomStart) {
          const entry = has(index.prefix, run.slice(0, n));
          if (entry) {
            hits.push(entry);
          }
        }
      }
      runCache.set(run, hits);
    }
    return caseEntry ? [...hits, caseEntry] : hits;
  }

  const wordIs = (atom, map) =>
    atom?.type === "word" && has(map, atom.lower) !== undefined
      ? has(map, atom.lower)
      : undefined;

  return function match(line) {
    const atoms = atomsOf(line);
    const found = new Map();
    const add = (entry) => found.set(entry.d, entry);

    atoms.forEach((atom, i) => {
      if (atom.type === "word") {
        wordHits(atom.text).forEach(add);

        const numbered = index.numbered.size
          ? wordIs(atom, index.numbered)
          : undefined;
        if (
          numbered &&
          atoms[i + 1]?.type === "space" &&
          atoms[i + 2]?.type === "word" &&
          /^\p{N}/u.test(atoms[i + 2].text)
        ) {
          add(numbered);
        }

        const pair = index.pair.size ? wordIs(atom, index.pair) : undefined;
        if (pair && atoms[i + 1]?.type === "space") {
          let j = i + 2;
          while (
            atoms[j] &&
            ((atoms[j].type === "word" && /^[a-z0-9]+$/.test(atoms[j].lower)) ||
              atoms[j].text === "-")
          ) {
            j += 1;
          }
          if (j > i + 2) {
            if (atoms[j]?.text === ",") {
              j += 1;
            }
            const second = atoms[j + 1];
            if (
              atoms[j]?.type === "space" &&
              second?.type === "word" &&
              second.lower.length >= pair.n2 &&
              digest(second.lower.slice(0, pair.n2)) === pair.d2
            ) {
              add(pair);
            }
          }
        }
      }

      if (atom.type !== "word" && atom.type !== "sep") {
        return;
      }
      let run = atom.lower;
      let raw = atom.text;
      for (let j = i + 1; j < atoms.length; j += 1) {
        const next = atoms[j];
        if (next.type === "barrier" || run.length > index.maxLength) {
          break;
        }
        const lastAtomStart = run.length;
        run += next.lower;
        raw += next.type === "space" ? " " : next.text;
        if (next.type !== "space") {
          runHits(raw, run, lastAtomStart).forEach(add);
        }
      }
    });
    return [...found.values()];
  };
}

function parseArgs(argv) {
  const paths = [];
  let summary = false;
  let term = null;
  let prefix = false;
  let caseSensitive = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--summary") {
      summary = true;
    } else if (arg === "--prefix") {
      prefix = true;
    } else if (arg === "--case") {
      caseSensitive = true;
    } else if (arg === "--path" && argv[index + 1]) {
      paths.push(argv[index + 1].replace(/\\/g, "/").replace(/\/+$/, ""));
      index += 1;
    } else if (arg === "--digest" && argv[index + 1]) {
      term = argv[index + 1];
      index += 1;
    } else {
      return null;
    }
  }
  if (term === null && (prefix || caseSensitive)) {
    return null;
  }
  if (prefix && caseSensitive) {
    return null;
  }
  if (term !== null && (paths.length > 0 || summary)) {
    return null;
  }
  return { paths, summary, term, prefix, caseSensitive };
}

function listCandidateFiles() {
  try {
    const output = execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    return output.split("\0").filter(Boolean);
  } catch {
    return walk(ROOT);
  }
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED_SEGMENTS.has(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full));
    } else if (entry.isFile()) {
      files.push(repoPath(full));
    }
  }
  return files;
}

function isExcluded(file) {
  const segments = file.split("/");
  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) {
    return true;
  }
  if (EXCLUDED_FILE_NAMES.has(segments[segments.length - 1])) {
    return true;
  }
  return EXCLUDED_PATHS.some((excluded) =>
    excluded.endsWith("/") ? file.startsWith(excluded) : file === excluded,
  );
}

function isBinary(file, buffer) {
  const dot = file.lastIndexOf(".");
  if (dot >= 0 && BINARY_EXTENSIONS.has(file.slice(dot).toLowerCase())) {
    return true;
  }
  return buffer.subarray(0, 8192).includes(0);
}

function allowedPatterns(rule, file) {
  return [...(rule.allow ?? []), ...(rule.allowIn?.[file] ?? [])];
}

function auditFile(file, match) {
  const full = join(ROOT, file);
  let buffer;
  try {
    if (!statSync(full).isFile()) {
      return [];
    }
    buffer = readFileSync(full);
  } catch {
    return [];
  }
  if (isBinary(file, buffer)) {
    return [];
  }
  const hits = [];
  const lines = buffer.toString("utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    const hit = (category, rule) =>
      hits.push({
        file,
        line: index + 1,
        category,
        rule,
        text: line.trim().slice(0, 160),
      });
    for (const rule of PATTERN_RULES) {
      let text = line;
      for (const allowed of allowedPatterns(rule, file)) {
        text = text.replace(allowed, (found) => " ".repeat(found.length));
      }
      if (rule.pattern.test(text)) {
        hit(rule.category, rule.id);
      }
    }
    for (const entry of match(line)) {
      hit(DIGEST_CATEGORY, entry.d);
    }
  });
  return hits;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    process.stderr.write(
      "Usage: node tools/audit-banned-terms.mjs [--path <dir>]... [--summary]\n" +
        "       node tools/audit-banned-terms.mjs --digest <term> [--prefix | --case]\n",
    );
    return 2;
  }
  if (args.term !== null) {
    const term = normalizeTerm(args.term, args.caseSensitive);
    if (!term) {
      process.stderr.write("--digest needs a non-empty term\n");
      return 2;
    }
    process.stdout.write(
      `${JSON.stringify({
        d: digest(term),
        n: term.length,
        match: args.prefix ? "prefix" : "exact",
        ...(args.caseSensitive ? { case: true } : {}),
      })}\n`,
    );
    return 0;
  }

  const match = createMatcher(loadDigests());
  const files = listCandidateFiles()
    .filter((file) => !isExcluded(file))
    .filter(
      (file) =>
        args.paths.length === 0 ||
        args.paths.some((path) => file === path || file.startsWith(`${path}/`)),
    )
    .sort();
  const hits = files.flatMap((file) => auditFile(file, match));

  if (args.summary) {
    const counts = new Map();
    for (const hit of hits) {
      const top = hit.file.includes("/") ? hit.file.split("/")[0] : ".";
      const key = `${top}\t${hit.category}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of [...counts].sort()) {
      process.stdout.write(`${key}\t${count}\n`);
    }
  } else {
    for (const hit of hits) {
      process.stdout.write(
        `${hit.file}:${hit.line}: [${hit.category}/${hit.rule}] ${hit.text}\n`,
      );
    }
  }
  process.stdout.write(
    `audit-banned-terms: ${files.length} files, ${hits.length} hits\n`,
  );
  return hits.length === 0 ? 0 : 1;
}

process.exitCode = main();
