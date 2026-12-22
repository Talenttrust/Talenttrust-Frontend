import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  findIntegrityHits,
  scanRoot,
  trackedSourceFiles,
} from '../../../scripts/check-source-integrity.mjs';

describe('source integrity matcher', () => {
  it('accepts clean source with valid template literals and imports', () => {
    const clean = [
      'import { api } from "@/lib/api";',
      'import type { EscrowContract } from "@/lib/api";',
      'import {',
      '  computeVested,',
      '} from "@/lib/vesting";',
      'export const path = `/contracts/${id}/milestones/${i}`;',
      'const separator = "=======";',
      '// ======= not a conflict marker when indented or commented',
      '  >>>>>>> not at line start',
      '',
    ].join('\n');
    expect(findIntegrityHits(clean)).toEqual([]);
  });

  it('reports the escaped template open pattern', () => {
    // TypeScript accepts this, but the runtime string is corrupted.
    const bad = 'export const p = `\\( {path}.milestones[${i}]`;\n';
    expect(findIntegrityHits(bad)).toEqual([
      { line: 1, rule: 'escaped-template-open' },
    ]);
  });

  it('reports the escaped template close pattern', () => {
    const bad = [
      'export const p = `/contracts/${id}/milestones[ \\){i}]`;',
    ].join('\n');
    expect(findIntegrityHits(bad)).toEqual([
      { line: 1, rule: 'escaped-template-close' },
    ]);
  });

  it('reports conflict markers at line start', () => {
    const bad = [
      '<<<<<<< HEAD',
      'const a = 1;',
      '=======',
      'const a = 2;',
      '>>>>>>> feature',
      '  =======',
      '// >>>>>>>',
    ].join('\n');
    expect(findIntegrityHits(bad)).toEqual([
      { line: 1, rule: 'conflict-marker' },
      { line: 3, rule: 'conflict-marker' },
      { line: 5, rule: 'conflict-marker' },
    ]);
  });

  it('reports identical single-line imports repeated in one file', () => {
    const bad = [
      'import { api } from "@/lib/api";',
      'import { formatAmount } from "@/lib/format";',
      'import { api } from "@/lib/api";',
      'import { api } from "@/lib/api";',
      'import {',
      '  something,',
      '} from "@/lib/other";',
      'import {',
      '  somethingElse,',
      '} from "@/lib/other";',
    ].join('\n');
    expect(findIntegrityHits(bad)).toEqual([
      { line: 3, rule: 'duplicate-import' },
      { line: 4, rule: 'duplicate-import' },
    ]);
  });

  it('reports every rule on one broken sample', () => {
    const bad = [
      'import { api } from "@/lib/api";',
      'const p = `\\( {path}.milestones[ \\){i}]`;',
      '<<<<<<< HEAD',
      'import { api } from "@/lib/api";',
      '=======',
      '>>>>>>> main',
    ].join('\n');
    expect(findIntegrityHits(bad)).toEqual([
      { line: 2, rule: 'escaped-template-open' },
      { line: 2, rule: 'escaped-template-close' },
      { line: 3, rule: 'conflict-marker' },
      { line: 4, rule: 'duplicate-import' },
      { line: 5, rule: 'conflict-marker' },
      { line: 6, rule: 'conflict-marker' },
    ]);
  });
});

describe('scanRoot', () => {
  it('scans tracked source patterns and formats hits as path:line rule', () => {
    const root = mkdtempSync(join(tmpdir(), 'source-integrity-'));
    try {
      mkdirSync(join(root, 'src/lib'), { recursive: true });
      mkdirSync(join(root, 'scripts/nested'), { recursive: true });
      writeFileSync(
        join(root, 'src/lib/schemas.ts'),
        'import { api } from "@/lib/api";\nconst p = `\\( {path}`;\nimport { api } from "@/lib/api";\n',
      );
      writeFileSync(join(root, 'scripts/helper.mjs'), '<<<<<<< HEAD\n');
      // Files outside the scanned globs are ignored.
      writeFileSync(join(root, 'src/lib/README.md'), '<<<<<<< HEAD\n');
      writeFileSync(join(root, 'scripts/nested/deep.mjs'), '<<<<<<< HEAD\n');

      expect(trackedSourceFiles(root)).toEqual([
        'scripts/helper.mjs',
        'src/lib/schemas.ts',
      ]);
      expect(scanRoot(root)).toEqual([
        'scripts/helper.mjs:1 conflict-marker',
        'src/lib/schemas.ts:2 escaped-template-open',
        'src/lib/schemas.ts:3 duplicate-import',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
