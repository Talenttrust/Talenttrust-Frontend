'use client';

import useSWR from 'swr';
import {
  FALLBACK_METADATA,
  getTokenMetadata,
  type TokenMetadata,
} from '@/lib/stellar/token';

export interface UseTokenMetadataResult {
  metadata: TokenMetadata;
  isLoading: boolean;
  isFallback: boolean;
}

export function tokenMetadataKey(tokenId: string): string {
  return `token-metadata:${tokenId}`;
}

async function fetchTokenMetadata(tokenId: string): Promise<TokenMetadata> {
  // Metadata is resolved on the client; server renders must not issue token RPC reads.
  if (typeof window === 'undefined') return FALLBACK_METADATA;
  return getTokenMetadata(tokenId);
}

/**
 * SWR-backed token metadata hook. Consumers sharing a token contract share
 * one request and see FALLBACK_METADATA (labelled as fallback) until it lands.
 */
export function useTokenMetadata(tokenId: string | null | undefined): UseTokenMetadataResult {
  const key = tokenId ? tokenMetadataKey(tokenId) : null;
  const { data, isLoading } = useSWR<TokenMetadata>(
    key,
    () => fetchTokenMetadata(tokenId as string),
    {
      fallbackData: FALLBACK_METADATA,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
      dedupingInterval: 60_000,
    },
  );
  const metadata = data ?? FALLBACK_METADATA;
  return {
    metadata,
    isLoading: Boolean(key) && isLoading,
    isFallback: metadata.isFallback,
  };
}
