// @vitest-environment node
// crypto.subtle comes from Node's WebCrypto here so the digest helpers run for real.
import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_HASH_BYTES,
  EvidenceError,
  MAX_EVIDENCE_BYTES,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  findMatchingHash,
  formatBytes,
  hashBytes,
  hashFile,
  hexToBytes,
  isEvidenceError,
  normalizeEvidenceHash,
  shortHash,
} from '../evidence';

const utf8 = (value: string) => new TextEncoder().encode(value);

// SHA-256 test vectors (FIPS 180-2 / NIST examples).
const EMPTY_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const ABC_HASH = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('hashBytes', () => {
  it('hashes the empty input to the known digest', async () => {
    await expect(hashBytes(utf8(''))).resolves.toBe(EMPTY_HASH);
  });

  it('hashes "abc" to the known digest', async () => {
    await expect(hashBytes(utf8('abc'))).resolves.toBe(ABC_HASH);
  });

  it('returns 32 bytes of lowercase hex', async () => {
    const digest = await hashBytes(utf8('dispute evidence'));
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(hexToBytes(digest)).toHaveLength(EVIDENCE_HASH_BYTES);
  });
});

describe('hashFile', () => {
  it('hashes a File without uploading it', async () => {
    const file = new File(['abc'], 'invoice.pdf', { type: 'application/pdf' });
    await expect(hashFile(file)).resolves.toBe(ABC_HASH);
  });

  it('produces the same digest in chunks of the same content', async () => {
    const content = 'milestone deliverables and chat logs';
    const whole = await hashFile(new File([content], 'a.txt'));
    const sameBytes = await hashBytes(utf8(content));
    expect(whole).toBe(sameBytes);
  });

  it('rejects files above the size cap before reading them', async () => {
    const oversized = {
      size: MAX_EVIDENCE_BYTES + 1,
      arrayBuffer: () => {
        throw new Error('should not read an oversized file');
      },
    } as unknown as Blob;

    await expect(hashFile(oversized)).rejects.toBeInstanceOf(EvidenceError);
    await expect(hashFile(oversized)).rejects.toThrow(/10 MB/);
  });

  it('honours a custom size cap', async () => {
    const file = new File(['0123456789'], 'tiny.bin');
    await expect(hashFile(file, { maxBytes: 10 })).resolves.toBe(await hashBytes(utf8('0123456789')));
    await expect(hashFile(file, { maxBytes: 9 })).rejects.toThrow(/9 B/);
  });

  it('accepts a file exactly at the cap', async () => {
    const file = new File(['0123456789'], 'exact.bin');
    await expect(hashFile(file, { maxBytes: 10 })).resolves.toHaveLength(64);
  });
});

describe('hex and base64 helpers', () => {
  it('round-trips bytes through hex', () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 255]);
    expect(bytesToHex(bytes)).toBe('00017f80ff');
    expect(hexToBytes('00017f80ff')).toEqual(bytes);
  });

  it('round-trips bytes through base64', () => {
    const bytes = hexToBytes(ABC_HASH);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });

  it('pads single digit bytes', () => {
    expect(bytesToHex(new Uint8Array([9]))).toBe('09');
  });

  it('rejects hex of an odd length', () => {
    expect(() => hexToBytes('abc')).toThrow(EvidenceError);
    expect(() => hexToBytes('')).toThrow(EvidenceError);
  });

  it('rejects non-hex characters', () => {
    expect(() => hexToBytes(`${'z'.repeat(63)}0`)).toThrow(EvidenceError);
  });
});

describe('normalizeEvidenceHash', () => {
  it('keeps valid lowercase hex as-is', () => {
    expect(normalizeEvidenceHash(ABC_HASH)).toBe(ABC_HASH);
  });

  it('lowercases uppercase hex', () => {
    expect(normalizeEvidenceHash(ABC_HASH.toUpperCase())).toBe(ABC_HASH);
  });

  it('accepts a 32-byte value returned by the contract', () => {
    expect(normalizeEvidenceHash(hexToBytes(ABC_HASH))).toBe(ABC_HASH);
  });

  it('accepts base64 text', () => {
    expect(normalizeEvidenceHash(bytesToBase64(hexToBytes(ABC_HASH)))).toBe(ABC_HASH);
  });

  it('rejects hashes that are not 32 bytes', () => {
    expect(() => normalizeEvidenceHash('abcd')).toThrow(EvidenceError);
    expect(() => normalizeEvidenceHash(new Uint8Array(31))).toThrow(EvidenceError);
  });

  it('rejects non-hash input', () => {
    expect(() => normalizeEvidenceHash(42 as unknown as string)).toThrow(EvidenceError);
  });
});

describe('display helpers', () => {
  it('shortens a digest without losing the ends', () => {
    expect(shortHash(ABC_HASH)).toBe('ba7816bf\u20260015ad');
  });

  it('leaves short values alone', () => {
    expect(shortHash('GABC', 6, 4)).toBe('GABC');
  });

  it('formats byte counts', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(MAX_EVIDENCE_BYTES)).toBe('10 MB');
    expect(formatBytes(-1)).toBe('unknown size');
  });
});

describe('findMatchingHash', () => {
  const candidates = [EMPTY_HASH, ABC_HASH];

  it('finds an exact match', () => {
    expect(findMatchingHash(ABC_HASH, candidates)).toBe(ABC_HASH);
  });

  it('ignores case', () => {
    expect(findMatchingHash(ABC_HASH.toUpperCase(), candidates)).toBe(ABC_HASH);
  });

  it('returns null when nothing matches', () => {
    expect(findMatchingHash('0'.repeat(64), candidates)).toBeNull();
    expect(findMatchingHash(ABC_HASH, [])).toBeNull();
  });
});

describe('isEvidenceError', () => {
  it('recognises its own error type', () => {
    expect(isEvidenceError(new EvidenceError('too big'))).toBe(true);
    expect(isEvidenceError(new Error('too big'))).toBe(false);
  });
});
