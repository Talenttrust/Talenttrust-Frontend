/**
 * On-chain token metadata reader.
 *
 * Reads `symbol` and `decimals` from a Soroban SEP-41 token contract via
 * read-only simulation and caches the result in memory so each contract is
 * only queried once per page load.
 *
 * Falls back to `{ symbol: "XLM", decimals: 7 }` whenever the simulation
 * fails (network unavailable, unit-test environment, native SAC). The
 * `isFallback` flag lets callers label values that are using defaults.
 */

import { simulateContractCallFor } from './rpc';

export interface TokenMetadata {
  symbol: string;
  decimals: number;
  /** True when symbol or decimals could not be read and defaults were used. */
  isFallback: boolean;
}

export const FALLBACK_METADATA: TokenMetadata = Object.freeze({
  symbol: 'XLM',
  decimals: 7,
  isFallback: true,
});

/** In-memory cache: contractId -> metadata */
const cache = new Map<string, TokenMetadata>();

/** In-flight reads keyed by contractId so concurrent callers share one RPC pair. */
const inFlight = new Map<string, Promise<TokenMetadata>>();

/**
 * Return the token's symbol and decimals.
 * Results are memoised; pass `bust = true` to force a fresh read.
 */
export function getTokenMetadata(
  contractId: string,
  bust = false,
): Promise<TokenMetadata> {
  if (!bust) {
    const cached = cache.get(contractId);
    if (cached) return Promise.resolve(cached);
    const pending = inFlight.get(contractId);
    if (pending) return pending;
  }

  let request: Promise<TokenMetadata> | undefined;
  request = (async (): Promise<TokenMetadata> => {
    try {
      const [rawSymbol, rawDecimals] = await Promise.all([
        simulateContractCallFor(contractId, 'symbol'),
        simulateContractCallFor(contractId, 'decimals'),
      ]);

      let isFallback = false;
      const symbol =
        typeof rawSymbol === 'string' && rawSymbol.length > 0
          ? rawSymbol
          : ((isFallback = true), FALLBACK_METADATA.symbol);

      const decimals =
        typeof rawDecimals === 'number' && Number.isInteger(rawDecimals) && rawDecimals >= 0
          ? rawDecimals
          : typeof rawDecimals === 'bigint' && rawDecimals >= 0n
            ? Number(rawDecimals)
            : ((isFallback = true), FALLBACK_METADATA.decimals);

      const meta: TokenMetadata = { symbol, decimals, isFallback };
      cache.set(contractId, meta);
      return meta;
    } catch {
      cache.set(contractId, FALLBACK_METADATA);
      return FALLBACK_METADATA;
    } finally {
      if (inFlight.get(contractId) === request) inFlight.delete(contractId);
    }
  })();

  if (!bust) inFlight.set(contractId, request);
  return request;
}

/** Clear the metadata cache (useful in tests). */
export function clearTokenMetadataCache(): void {
  cache.clear();
  inFlight.clear();
}
