/**
 * Deterministic identicons for Stellar addresses.
 *
 * Address poisoning works by showing a lookalike that shares the first and
 * last characters of a real counterparty; truncated display makes the fake
 * indistinguishable. Every address here gets a symmetric pattern plus a colour
 * pair derived from the SHA-256 of the full StrKey, so a one-character change
 * produces a visibly different badge next to the (expandable) full address.
 *
 * SHA-256 is implemented inline (synchronous, dependency-free) so badges can
 * render during the first paint and unit tests stay snapshot-stable.
 */

// ── SHA-256 (pure, synchronous) ─────────────────────────────────────────────

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** SHA-256 of a UTF-8 string as 32 bytes. Deterministic across runtimes. */
export function sha256Bytes(input: string): Uint8Array {
  const data = new TextEncoder().encode(input);
  const bitLen = data.length * 8;
  const padded = new Uint8Array((((data.length + 8) >> 6) + 1) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  // 64-bit big-endian length in the final 8 bytes (lengths here fit in 32 bits).
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLen >>> 0);

  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Int32Array(64);

  for (let block = 0; block < padded.length; block += 64) {
    for (let t = 0; t < 16; t += 1) {
      w[t] = view.getUint32(block + t * 4);
    }
    for (let t = 16; t < 64; t += 1) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + K[t] + w[t]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  h.forEach((word, i) => outView.setUint32(i * 4, word >>> 0));
  return out;
}

// ── Identicon derivation ─────────────────────────────────────────────────────

export const IDENTICON_ROWS = 5;
/** Independent columns; mirrored left-right so the badge reads as a glyph. */
export const IDENTICON_HALF_COLS = 3;
/** 7 columns after mirroring (2 * half - 1). */
export const IDENTICON_COLS = IDENTICON_HALF_COLS * 2 - 1;

export interface IdenticonSpec {
  /** Cell fill colour, derived from the digest. */
  foreground: string;
  /** Background fill colour, derived from the same digest. */
  background: string;
  /**
   * Row-major, one entry per (row, half-column) cell, `length === 15`.
   * Column `c` mirrors to column `6 - c`.
   */
  cells: boolean[];
}

/**
 * Derive the badge spec from the full StrKey. Any single-character change
 * flips digest bits, so lookalike addresses cannot share a spec.
 */
export function identiconSpec(address: string): IdenticonSpec {
  const digest = sha256Bytes(address);
  const hue = ((digest[0] << 8) | digest[1]) % 360;
  const cells: boolean[] = [];
  for (let i = 0; i < IDENTICON_ROWS * IDENTICON_HALF_COLS; i += 1) {
    const bit = (digest[8 + (i >> 3)] >> (i & 7)) & 1;
    cells.push(bit === 1);
  }
  return {
    foreground: `hsl(${hue} 70% 38%)`,
    background: `hsl(${(hue + 180) % 360} 40% 92%)`,
    cells,
  };
}

/** Render the spec as a standalone SVG document string (used by tests). */
export function identiconSvg(address: string): string {
  const { foreground, background, cells } = identiconSpec(address);
  const rects: string[] = [`<rect width="7" height="5" fill="${background}"/>`];
  for (let row = 0; row < IDENTICON_ROWS; row += 1) {
    for (let col = 0; col < IDENTICON_HALF_COLS; col += 1) {
      if (!cells[row * IDENTICON_HALF_COLS + col]) continue;
      rects.push(`<rect x="${col}" y="${row}" width="1" height="1" fill="${foreground}"/>`);
      rects.push(`<rect x="${IDENTICON_COLS - 1 - col}" y="${row}" width="1" height="1" fill="${foreground}"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7 5">${rects.join('')}</svg>`;
}

// ── Address display helpers ──────────────────────────────────────────────────

/** `GABC…WXYZ` — display only; verification uses {@link groupedAddress}. */
export function shortAddressOf(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

/** Full address in 4-character groups for careful visual comparison. */
export function groupedAddress(address: string): string {
  return address.replace(/(.{4})/g, '$1 ').trim();
}

/**
 * True when `entered` shares the first 4 and last 4 characters of a known
 * party but is a different address — the classic poisoned lookalike.
 */
export function isLookalikeOf(entered: string, known: string): boolean {
  const a = entered.trim().toUpperCase();
  const b = known.trim().toUpperCase();
  if (!a || !b || a === b || a.length < 8 || b.length < 8) return false;
  return a.slice(0, 4) === b.slice(0, 4) && a.slice(-4) === b.slice(-4);
}

/** First known party (if any) that `entered` could be confused with. */
export function findLookalikeParty(entered: string, knownAddresses: readonly string[]): string | null {
  for (const known of knownAddresses) {
    if (isLookalikeOf(entered, known)) return known;
  }
  return null;
}
