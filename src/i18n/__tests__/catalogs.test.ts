/**
 * Verifies that every key present in the English (source) catalog also exists
 * in the Spanish catalog with a non-empty string value.
 *
 * Because `es` is typed as `typeof en` (via the `Messages` type), TypeScript
 * already catches structural mismatches at compile time (`npm run lint`).
 * This runtime test provides an additional safety net for edge-cases like
 * empty strings and ensures the shape check runs in CI.
 */
import { describe, it, expect } from 'vitest';
import en from '../en';
import es from '../es';

type Catalog = typeof en;

/** Recursively collect all leaf key paths from a catalog object. */
function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object') {
      keys.push(...collectKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

/** Follow a dot-separated path to retrieve a value from a nested object. */
function getByPath(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => {
    if (node !== null && typeof node === 'object') {
      return (node as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

describe('i18n catalog — es matches en', () => {
  const enKeys = collectKeys(en as unknown as Record<string, unknown>);

  it('has at least one key (sanity check)', () => {
    expect(enKeys.length).toBeGreaterThan(0);
  });

  it.each(enKeys)('es has a non-empty string for key "%s"', (key) => {
    const value = getByPath(es as unknown as Record<string, unknown>, key);
    expect(typeof value).toBe('string');
    expect((value as string).length).toBeGreaterThan(0);
  });
});

describe('i18n catalog — en self-check (non-empty strings)', () => {
  const enKeys = collectKeys(en as unknown as Record<string, unknown>);

  it.each(enKeys)('en key "%s" is a non-empty string', (key) => {
    const value = getByPath(en as unknown as Record<string, unknown>, key);
    expect(typeof value).toBe('string');
    expect((value as string).length).toBeGreaterThan(0);
  });
});

describe('es catalog TypeScript type check (structural)', () => {
  it('es is assignable to the Messages type (compile-time guard, always passes at runtime)', () => {
    // If this file compiles without error, the type constraint held.
    const catalog: Catalog = es;
    expect(catalog).toBeDefined();
  });
});
