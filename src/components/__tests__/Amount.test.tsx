import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Amount, TokenSymbol, formatAmountValue } from '../Amount';
import type { TokenMetadata } from '@/lib/stellar/token';

const tokenApi = vi.hoisted(() => ({ getTokenMetadata: vi.fn() }));

vi.mock('@/lib/stellar/token', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stellar/token')>();
  return { ...actual, getTokenMetadata: tokenApi.getTokenMetadata };
});

const USDC_CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const usdcMetadata: TokenMetadata = { symbol: 'USDC', decimals: 6, isFallback: false };

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>
);

beforeEach(() => {
  tokenApi.getTokenMetadata.mockReset();
});

describe('Amount', () => {
  it('formats a non-7-decimal token fixture with its symbol and hides the raw address from the label', async () => {
    tokenApi.getTokenMetadata.mockResolvedValue(usdcMetadata);

    render(<Amount value={1_500_000n} token={USDC_CONTRACT} />, { wrapper });

    const value = await screen.findByText('1.5 USDC');
    const root = value.closest('.amount') as HTMLElement;
    expect(root).toBeInTheDocument();
    expect(root).not.toHaveAttribute('data-fallback');
    expect(root).toHaveAttribute('title', expect.stringContaining(USDC_CONTRACT));
    expect(screen.queryByText(USDC_CONTRACT)).not.toBeInTheDocument();
  });

  it('falls back to labelled defaults while token metadata is loading', async () => {
    let resolveMetadata!: (metadata: TokenMetadata) => void;
    tokenApi.getTokenMetadata.mockReturnValue(
      new Promise<TokenMetadata>((resolve) => {
        resolveMetadata = resolve;
      }),
    );

    render(<Amount value={1_500_000n} token={USDC_CONTRACT} />, { wrapper });

    const loading = await screen.findByText('0.15 XLM');
    const root = loading.closest('.amount') as HTMLElement;
    expect(root).toHaveAttribute('data-fallback', 'true');
    expect(root).toHaveClass('amount-fallback');
    expect(root).toHaveAttribute('title', expect.stringMatching(/metadata unavailable.*fallback XLM/i));
    expect(screen.getByLabelText(/0\.15 XLM \(fallback token metadata\)/i)).toBeInTheDocument();

    await act(async () => {
      resolveMetadata(usdcMetadata);
    });

    expect(await screen.findByText('1.5 USDC')).toBeInTheDocument();
    expect(screen.queryByText('0.15 XLM')).not.toBeInTheDocument();
  });

  it('marks and labels the fallback when metadata cannot be read', async () => {
    tokenApi.getTokenMetadata.mockResolvedValue({
      symbol: 'XLM',
      decimals: 7,
      isFallback: true,
    });

    render(<Amount value={5_000_000n} token={USDC_CONTRACT} />, { wrapper });

    const value = await screen.findByText('0.5 XLM');
    const root = value.closest('.amount') as HTMLElement;
    expect(root).toHaveAttribute('data-fallback', 'true');
    expect(root).toHaveAccessibleName(/fallback token metadata/i);
    expect(root).toHaveAttribute('title', expect.stringContaining(USDC_CONTRACT));
  });

  it('shares a single metadata read across components for the same token', async () => {
    tokenApi.getTokenMetadata.mockResolvedValue(usdcMetadata);

    render(
      <>
        <Amount value={1_000_000n} token={USDC_CONTRACT} />
        <TokenSymbol token={USDC_CONTRACT} />
        <Amount value={2_500_000n} token={USDC_CONTRACT} />
      </>,
      { wrapper },
    );

    expect(await screen.findByText('1 USDC')).toBeInTheDocument();
    expect(await screen.findByText('2.5 USDC')).toBeInTheDocument();
    expect(tokenApi.getTokenMetadata).toHaveBeenCalledTimes(1);
  });
});

describe('TokenSymbol', () => {
  it('renders the token symbol instead of the contract address', async () => {
    tokenApi.getTokenMetadata.mockResolvedValue(usdcMetadata);

    render(<TokenSymbol token={USDC_CONTRACT} />, { wrapper });

    expect(await screen.findByText('USDC')).toBeInTheDocument();
    expect(screen.queryByText(USDC_CONTRACT)).not.toBeInTheDocument();
    expect(screen.getByText('USDC')).toHaveAttribute('title', expect.stringContaining(USDC_CONTRACT));
  });
});

describe('formatAmountValue', () => {
  it('formats arbitrary decimals and renders an em dash for non-integer numbers', () => {
    expect(formatAmountValue(1_500_000n, { symbol: 'USDC', decimals: 6 })).toBe('1.5 USDC');
    expect(formatAmountValue(42, { symbol: 'NFT', decimals: 0 })).toBe('42 NFT');
    expect(formatAmountValue(-2_500_000n, { symbol: 'USDC', decimals: 6 })).toBe('-2.5 USDC');
    expect(formatAmountValue(1.5, { symbol: 'XLM', decimals: 7 })).toBe('—');
  });
});
