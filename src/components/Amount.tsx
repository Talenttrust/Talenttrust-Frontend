'use client';

import { formatTokenAmount } from '@/lib/stellar/stroops';
import { useTokenMetadata } from '@/hooks/useTokenMetadata';

export interface AmountProps {
  /** Raw smallest-unit amount, e.g. stroops for XLM or base units for SEP-41 tokens. */
  value: number | bigint;
  /** SEP-41 token contract address (or a symbol shorthand in legacy fixtures). */
  token: string;
  className?: string;
}

function toRawAmount(value: number | bigint): bigint | null {
  if (typeof value === 'bigint') return value;
  if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
  return BigInt(value);
}

/** Format a raw amount with the supplied metadata (used for aria labels and summaries). */
export function formatAmountValue(
  value: number | bigint,
  metadata: { symbol: string; decimals: number },
): string {
  const raw = toRawAmount(value);
  return raw === null ? '—' : formatTokenAmount(raw, metadata.decimals, metadata.symbol);
}

/**
 * Displays a raw token amount using the token's on-chain symbol and decimals.
 * The token contract address is available in the tooltip; fallback metadata is
 * labelled visibly and accessibly.
 */
export function Amount({ value, token, className }: AmountProps) {
  const { metadata } = useTokenMetadata(token);
  const formatted = formatAmountValue(value, metadata);
  const fallback = metadata.isFallback;
  const title = fallback
    ? `Token contract: ${token} — metadata unavailable, using fallback ${metadata.symbol} (${metadata.decimals} decimals)`
    : `Token contract: ${token} — ${metadata.symbol} (${metadata.decimals} decimals)`;

  return (
    <span
      className={['amount', fallback ? 'amount-fallback' : '', className].filter(Boolean).join(' ')}
      data-token={token}
      data-fallback={fallback ? 'true' : undefined}
      title={title}
      aria-label={
        fallback
          ? `${formatted} (fallback token metadata)`
          : undefined
      }
    >
      <span className="amount-value">{formatted}</span>
    </span>
  );
}

/** Small token symbol label backed by the same metadata cache (never the raw address). */
export function TokenSymbol({ token, className }: { token: string; className?: string }) {
  const { metadata } = useTokenMetadata(token);
  return (
    <span
      className={['token-symbol', className].filter(Boolean).join(' ')}
      data-token={token}
      data-fallback={metadata.isFallback ? 'true' : undefined}
      title={`Token contract: ${token}`}
    >
      {metadata.symbol}
    </span>
  );
}
