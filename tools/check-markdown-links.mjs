#!/usr/bin/env node
/**
 * Checks that every relative link in the repository's Markdown files
 * resolves: the target file or folder exists and, for a `#fragment` into a
 * Markdown file, a heading (GitHub slug) or an explicit `id`/`name` anchor
 * with that name exists. External links (any `scheme:` or `//host`) are not
 * fetched. Links inside fenced code blocks and inline code are ignored.
 *
 * Files are taken from git (tracked plus untracked, honouring .gitignore),
 * or from a directory walk when git is not available, minus the exclusions
 * below.
 *
 * Usage: node tools/check-markdown-links.mjs
 * Exit code: 0 every link resolves, 1 broken links found.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Path segments that are never checked, wherever they occur: dependencies,
 * VCS data, build output, caches and local working notes. Other gitignored
 * output folders need no entry while the list comes from git, which already
 * omits ignored files; the directory walk fallback skips every folder whose
 * name is listed in a `.gitignore` line of the repository root.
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

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function listMarkdownFiles() {
  let files;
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
    files = output.split("\0").filter(Boolean);
  } catch {
    files = walk(ROOT, ignoredFolderNames());
  }
  return files
    .filter((file) => file.toLowerCase().endsWith(".md"))
    .filter((file) => !file.split("/").some((s) => EXCLUDED_SEGMENTS.has(s)))
    .filter((file) => existsSync(join(ROOT, file)))
    .sort();
}

/**
 * Folder names from plain `name/` or `/name/` lines of the root
 * `.gitignore` (no wildcards), used only by the directory walk.
 */
function ignoredFolderNames() {
  try {
    return new Set(
      readFileSync(join(ROOT, ".gitignore"), "utf8")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^\/?[\w.-]+\/$/.test(line))
        .map((line) => line.replace(/^\//, "").replace(/\/$/, "")),
    );
  } catch {
    return new Set();
  }
}

function walk(dir, ignored) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED_SEGMENTS.has(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!ignored.has(entry.name)) {
        files.push(...walk(full, ignored));
      }
    } else if (entry.isFile()) {
      files.push(relative(ROOT, full).split(sep).join("/"));
    }
  }
  return files;
}

/** Lines of a Markdown page with fenced code blocks blanked out. */
function proseLines(markdown) {
  let fence = null;
  return markdown.split(/\r?\n/).map((line) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length
      ) {
        fence = null;
      }
      return "";
    }
    if (marker) {
      fence = marker[1];
      return "";
    }
    return line;
  });
}

function stripInlineCode(line) {
  return line.replace(/(`+)[\s\S]*?\1/g, (match) => " ".repeat(match.length));
}

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to dashes. */
function githubSlug(heading) {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/`/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
    .replace(/ /g, "-");
}

const anchorCache = new Map();

function anchorsOf(file) {
  if (anchorCache.has(file)) {
    return anchorCache.get(file);
  }
  const anchors = new Set();
  const seen = new Map();
  for (const line of proseLines(readFileSync(file, "utf8"))) {
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const base = githubSlug(heading[1]);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      anchors.add(count === 0 ? base : `${base}-${count}`);
    }
    for (const match of line.matchAll(/<[^>]+\s(?:id|name)="([^"]+)"/g)) {
      // GitHub matches fragments case-insensitively; so does this check.
      anchors.add(match[1].toLowerCase());
    }
  }
  anchorCache.set(file, anchors);
  return anchors;
}

function linkTargets(line) {
  const text = stripInlineCode(line);
  const targets = [];
  for (const match of text.matchAll(
    /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g,
  )) {
    targets.push(match[1]);
  }
  const definition = /^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/.exec(text);
  if (definition) {
    targets.push(definition[1]);
  }
  for (const match of text.matchAll(
    /<(?:a|img)\s[^>]*(?:href|src)="([^"]+)"/g,
  )) {
    targets.push(match[1]);
  }
  return targets;
}

function checkTarget(file, target) {
  if (EXTERNAL.test(target)) {
    return null;
  }
  const hashIndex = target.indexOf("#");
  const pathPart = (hashIndex >= 0 ? target.slice(0, hashIndex) : target).split(
    "?",
  )[0];
  const fragment = hashIndex >= 0 ? target.slice(hashIndex + 1) : "";
  let decoded;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return "malformed URL encoding";
  }
  const resolved =
    decoded === ""
      ? join(ROOT, file)
      : decoded.startsWith("/")
        ? join(ROOT, decoded)
        : resolve(dirname(join(ROOT, file)), decoded);
  const fromRoot = relative(ROOT, resolved);
  if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
    return "points outside the repository";
  }
  if (!existsSync(resolved)) {
    return "target does not exist";
  }
  if (
    fragment &&
    statSync(resolved).isFile() &&
    resolved.toLowerCase().endsWith(".md")
  ) {
    if (!anchorsOf(resolved).has(decodeURIComponent(fragment).toLowerCase())) {
      return `no heading or anchor "#${fragment}" in ${relative(ROOT, resolved).split(sep).join("/")}`;
    }
  }
  return null;
}

function main() {
  const files = listMarkdownFiles();
  const problems = [];
  let links = 0;
  for (const file of files) {
    const lines = proseLines(readFileSync(join(ROOT, file), "utf8"));
    lines.forEach((line, index) => {
      for (const target of linkTargets(line)) {
        links += 1;
        const problem = checkTarget(file, target);
        if (problem) {
          problems.push(`${file}:${index + 1}: ${target} -> ${problem}`);
        }
      }
    });
  }
  for (const problem of problems) {
    process.stdout.write(`${problem}\n`);
  }
  process.stdout.write(
    `check-markdown-links: ${files.length} files, ${links} links, ${problems.length} broken\n`,
  );
  return problems.length === 0 ? 0 : 1;
}

process.exitCode = main();
