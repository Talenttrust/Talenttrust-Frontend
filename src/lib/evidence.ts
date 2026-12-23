/**
 * In-browser evidence hashing for dispute evidence.
 *
 * Files never leave the browser: `hashFile` digests the bytes locally and only
 * the 32-byte SHA-256 digest is submitted on-chain via `submit_evidence`. An
 * arbiter (or anyone else) can drop the same file into the panel to check that
 * its digest matches a submitted entry.
 */

/** Bytes in the on-chain `evidence_hash: BytesN<32>` argument. */
export const EVIDENCE_HASH_BYTES = 32;

/**
 * Largest file the panel will hash (10 MiB). The digest is computed in one
 * `crypto.subtle` call, so the buffer must stay bounded; bigger files are
 * rejected before anything is read into memory.
 */
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;

export class EvidenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvidenceError';
  }
}

export function isEvidenceError(value: unknown): value is EvidenceError {
  return value instanceof EvidenceError;
}

/** Human-readable byte count: `512 B`, `1.5 KB`, `12 MB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'unknown size';
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} ${units[unit]}`;
}

/** Throws when a file is bigger than the cap the hasher accepts. */
export function assertEvidenceSize(size: number, maxBytes: number = MAX_EVIDENCE_BYTES): void {
  if (!Number.isFinite(size) || size < 0) {
    throw new EvidenceError('Unable to read this file: its size is unknown.');
  }
  if (size > maxBytes) {
    throw new EvidenceError(
      `File is too large (${formatBytes(size)}). Evidence files must be ${formatBytes(maxBytes)} or smaller.`,
    );
  }
}

const HEX_DIGITS = /^[0-9a-f]+$/i;

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

/**
 * Parse a lowercase/uppercase hex string into bytes.
 * Rejects odd lengths and non-hex characters rather than decoding garbage.
 */
export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length === 0 || clean.length % 2 !== 0) {
    throw new EvidenceError('A hex string must have an even number of characters.');
  }
  if (!HEX_DIGITS.test(clean)) {
    throw new EvidenceError('A hex string may only contain the digits 0-9 and the letters a-f.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Normalise a hash coming back from the chain (raw 32 bytes, base64 or hex)
 * into the lowercase hex form the panel displays and compares.
 */
export function normalizeEvidenceHash(value: string | Uint8Array | ArrayLike<number>): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^[0-9a-f]{64}$/i.test(trimmed)) return trimmed.toLowerCase();
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(trimmed);
    } catch {
      throw new EvidenceError('Unrecognised evidence hash: expected 64 hex characters or base64.');
    }
    return normalizeEvidenceHash(bytes);
  }
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  if (bytes.length !== EVIDENCE_HASH_BYTES) {
    throw new EvidenceError(
      `Unrecognised evidence hash: expected ${EVIDENCE_HASH_BYTES} bytes, received ${bytes.length}.`,
    );
  }
  return bytesToHex(bytes);
}

async function digestSha256(bytes: Uint8Array): Promise<ArrayBuffer> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new EvidenceError(
      'This browser cannot hash files here. Open the site over https or on localhost and try again.',
    );
  }
  // Copy into a fresh buffer: `digest` rejects views over shared memory.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return subtle.digest('SHA-256', copy);
}

/** SHA-256 of a byte array, as lowercase hex. */
export async function hashBytes(bytes: Uint8Array): Promise<string> {
  return bytesToHex(new Uint8Array(await digestSha256(bytes)));
}

export type HashFileOptions = { maxBytes?: number };

/**
 * SHA-256 of a `File`/`Blob`, as lowercase hex.
 * Enforces the size cap before reading so an oversized file is never buffered.
 */
export async function hashFile(file: Blob, options: HashFileOptions = {}): Promise<string> {
  const maxBytes = options.maxBytes ?? MAX_EVIDENCE_BYTES;
  assertEvidenceSize(file.size, maxBytes);
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    assertEvidenceSize(buffer.byteLength, maxBytes);
  }
  return bytesToHex(new Uint8Array(await digestSha256(new Uint8Array(buffer))));
}

/** `ba7816bf…f20015ad` style abbreviation for dense lists. */
export function shortHash(hash: string, head = 8, tail = 6): string {
  const clean = hash.trim();
  if (clean.length <= head + tail + 1) return clean;
  return `${clean.slice(0, head)}…${clean.slice(-tail)}`;
}

/** Case-insensitive comparison of a candidate hash against submitted ones. */
export function findMatchingHash(
  hash: string,
  submitted: readonly string[],
): string | null {
  const target = hash.trim().toLowerCase();
  for (const candidate of submitted) {
    if (candidate.trim().toLowerCase() === target) return candidate;
  }
  return null;
}
