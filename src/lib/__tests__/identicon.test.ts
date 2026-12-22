import { describe, expect, it } from 'vitest';
import {
  IDENTICON_COLS,
  IDENTICON_HALF_COLS,
  IDENTICON_ROWS,
  groupedAddress,
  identiconSpec,
  identiconSvg,
  isLookalikeOf,
  findLookalikeParty,
  sha256Bytes,
  shortAddressOf,
} from '../identicon';

const ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
/** Shares the first 4 and last 4 characters with ACCOUNT — a poisoned twin. */
const LOOKALIKE = `GAAA${'X'.repeat(47)}AWHF`;
const OTHER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC6PV';

const hex = (bytes: Uint8Array): string =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

describe('sha256Bytes', () => {
  it('matches the FIPS 180-4 vectors', () => {
    expect(hex(sha256Bytes(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hex(sha256Bytes('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('handles multi-byte UTF-8 input', () => {
    expect(hex(sha256Bytes('é'))).toHaveLength(64);
    expect(hex(sha256Bytes('é'))).toBe(hex(sha256Bytes('é')));
  });
});

describe('identiconSpec', () => {
  it('is deterministic per address', () => {
    expect(identiconSpec(ACCOUNT)).toEqual(identiconSpec(ACCOUNT));
  });

  it('derives a 15-cell mirrored grid and an HSL colour pair', () => {
    const spec = identiconSpec(ACCOUNT);
    expect(spec.cells).toHaveLength(IDENTICON_ROWS * IDENTICON_HALF_COLS);
    expect(spec.cells.every((c) => typeof c === 'boolean')).toBe(true);
    expect(spec.foreground).toMatch(/^hsl\(\d+ 70% 38%\)$/);
    expect(spec.background).toMatch(/^hsl\(\d+ 40% 92%\)$/);
    expect(IDENTICON_COLS).toBe(IDENTICON_HALF_COLS * 2 - 1);
  });

  it('differs for a lookalike address that shares prefix and suffix', () => {
    expect(identiconSpec(LOOKALIKE)).not.toEqual(identiconSpec(ACCOUNT));
    expect(identiconSvg(LOOKALIKE)).not.toBe(identiconSvg(ACCOUNT));
  });

  it('differs between distinct addresses', () => {
    expect(identiconSvg(OTHER)).not.toBe(identiconSvg(ACCOUNT));
  });

  it('is snapshot-stable', () => {
    expect(identiconSpec(ACCOUNT)).toMatchSnapshot();
    expect(identiconSvg(ACCOUNT)).toMatchSnapshot();
    expect(identiconSvg(LOOKALIKE)).toMatchSnapshot();
  });
});

describe('identiconSvg', () => {
  it('emits a symmetric 7x5 grid document', () => {
    const svg = identiconSvg(ACCOUNT);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7 5">')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    // Background rect plus mirrored cell pairs.
    const rects = svg.match(/<rect/g)?.length ?? 0;
    expect(rects % 2).toBe(1); // background makes the count odd
    const spec = identiconSpec(ACCOUNT);
    expect(rects).toBe(1 + spec.cells.filter(Boolean).length * 2);
  });
});

describe('address helpers', () => {
  it('truncates long addresses to 4…4 and leaves short ones intact', () => {
    expect(shortAddressOf(ACCOUNT)).toBe('GAAA…AWHF');
    expect(shortAddressOf('GWHF')).toBe('GWHF');
  });

  it('groups the full address in 4-character blocks', () => {
    expect(groupedAddress('ABCDEFGH')).toBe('ABCD EFGH');
    expect(groupedAddress('ABC')).toBe('ABC');
  });

  it('flags prefix-and-suffix lookalikes only', () => {
    expect(isLookalikeOf(LOOKALIKE, ACCOUNT)).toBe(true);
    expect(isLookalikeOf(ACCOUNT, ACCOUNT)).toBe(false);
    expect(isLookalikeOf(OTHER, ACCOUNT)).toBe(false);
    expect(isLookalikeOf('GAAA', ACCOUNT)).toBe(false);
  });

  it('finds the first confusable known party', () => {
    expect(findLookalikeParty(LOOKALIKE, [OTHER, ACCOUNT])).toBe(ACCOUNT);
    expect(findLookalikeParty(ACCOUNT, [ACCOUNT, OTHER])).toBeNull();
    expect(findLookalikeParty(LOOKALIKE, [])).toBeNull();
  });
});
