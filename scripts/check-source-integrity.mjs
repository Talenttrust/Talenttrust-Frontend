// Fast source check: fail on merge artefacts that TypeScript still accepts.
// Scans tracked src/**/*.{ts,tsx} and scripts/*.mjs for escaped template
// literals, leftover conflict markers and repeated identical import lines.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RULES = [
  { name: 'escaped-template-open', pattern: /\\\(\s*\{/ },
  { name: 'escaped-template-close', pattern: /\\\)\s*\{/ },
  { name: 'conflict-marker', pattern: /^(?:<{7}|={7}|>{7})/ },
];

// Single-line imports only: multi-line `import { ... } from '...'` blocks
// legitimately repeat their opening `import {` line.
const IMPORT_LINE = /^import\s+.+(?:;|\bfrom\s+['"])/;
const SCANNED_FILE = /^(?:src\/.*\.tsx?|scripts\/[^/]+\.mjs)$/;

/**
 * Returns `{ line, rule }` for every integrity violation in `source`.
 * @param {string} source
 * @returns {Array<{ line: number, rule: string }>}
 */
export function findIntegrityHits(source) {
  const hits = [];
  const seenImports = new Set();
  source.split(/\r?\n/).forEach((line, index) => {
    const lineNo = index + 1;
    for (const rule of RULES) {
      if (rule.pattern.test(line)) hits.push({ line: lineNo, rule: rule.name });
    }
    const trimmed = line.trim();
    if (IMPORT_LINE.test(trimmed)) {
      if (seenImports.has(trimmed)) {
        hits.push({ line: lineNo, rule: 'duplicate-import' });
      } else {
        seenImports.add(trimmed);
      }
    }
  });
  return hits;
}

/** @param {string} rootDir */
function walkSourceFiles(rootDir) {
  const walk = (dir) =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  const srcDir = join(rootDir, 'src');
  const scriptsDir = join(rootDir, 'scripts');
  const rel = (p) => p.slice(rootDir.length + 1).replace(/\\/g, '/');
  const fromSrc = existsSync(srcDir)
    ? walk(srcDir).filter((p) => /\.tsx?$/.test(p))
    : [];
  const fromScripts = existsSync(scriptsDir)
    ? readdirSync(scriptsDir)
        .map((f) => join(scriptsDir, f))
        .filter((p) => statSync(p).isFile() && /\.mjs$/.test(p))
    : [];
  return [...fromSrc, ...fromScripts].map(rel).filter((f) => SCANNED_FILE.test(f)).sort();
}

/**
 * Tracked `.ts`/`.tsx` files under `src/` plus top-level `.mjs` files under
 * `scripts/`. Falls back to a filesystem walk outside a git checkout.
 * @param {string} rootDir
 * @returns {string[]}
 */
export function trackedSourceFiles(rootDir) {
  let raw;
  try {
    raw = execFileSync('git', ['ls-files', '-z', '--', 'src', 'scripts'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return walkSourceFiles(rootDir);
  }
  return raw
    .split('\0')
    .filter((f) => SCANNED_FILE.test(f))
    .sort();
}

/**
 * Formatted `path:line rule` violations across all tracked source files.
 * @param {string} rootDir
 * @returns {string[]}
 */
export function scanRoot(rootDir) {
  const violations = [];
  for (const rel of trackedSourceFiles(rootDir)) {
    const source = readFileSync(join(rootDir, rel), 'utf8');
    for (const hit of findIntegrityHits(source)) {
      violations.push(`${rel}:${hit.line} ${hit.rule}`);
    }
  }
  return violations;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rootDir = fileURLToPath(new URL('../', import.meta.url));
  const violations = scanRoot(rootDir);
  if (violations.length) {
    for (const violation of violations) console.error(violation);
    console.error(`Source integrity check failed: ${violations.length} violation(s)`);
    process.exit(1);
  }
  console.log('OK: source integrity check passed');
}
