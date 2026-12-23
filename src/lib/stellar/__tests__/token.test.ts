import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getTokenMetadata, clearTokenMetadataCache, FALLBACK_METADATA } from '../token';

vi.mock('../rpc', () => ({
  simulateContractCallFor: vi.fn(),
}));

import { buildSimulationTransaction, simulateContractCallFor } from '../rpc';
const mockSimulate = simulateContractCallFor as ReturnType<typeof vi.fn>;

beforeEach(() => {
  clearTokenMetadataCache();
  mockSimulate.mockReset();
});

describe('getTokenMetadata', () => {
  it('keeps simulation arguments in the transaction call', () => {
    const tx = buildSimulationTransaction(
      'GADMINAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'balance',
      [7],
    );
    const operation = tx.operations[0] as any;
    expect(operation.func().invokeContract().args()).toHaveLength(1);
  });

  it('returns symbol and decimals from the contract', async () => {
    mockSimulate
      .mockResolvedValueOnce('USDC')   // symbol
      .mockResolvedValueOnce(6);       // decimals

    const meta = await getTokenMetadata('CONTRACT_A');
    expect(meta).toEqual({ symbol: 'USDC', decimals: 6, isFallback: false });
  });

  it('caches the result and does not call simulate twice', async () => {
    mockSimulate.mockResolvedValue('XLM').mockResolvedValueOnce('USDC').mockResolvedValueOnce(6);

    await getTokenMetadata('CONTRACT_B');
    await getTokenMetadata('CONTRACT_B');
    // simulate called only on first fetch (2 calls for symbol + decimals)
    expect(mockSimulate).toHaveBeenCalledTimes(2);
  });

  it('busts cache when bust=true', async () => {
    mockSimulate.mockResolvedValue('XLM');
    mockSimulate
      .mockResolvedValueOnce('USDC').mockResolvedValueOnce(6)
      .mockResolvedValueOnce('USDC').mockResolvedValueOnce(6);

    await getTokenMetadata('CONTRACT_C');
    await getTokenMetadata('CONTRACT_C', true);
    expect(mockSimulate).toHaveBeenCalledTimes(4);
  });

  it('falls back to XLM/7 when simulation throws', async () => {
    mockSimulate.mockRejectedValue(new Error('network error'));
    const meta = await getTokenMetadata('CONTRACT_ERR');
    expect(meta).toEqual(FALLBACK_METADATA);
  });

  it('falls back to XLM/7 for empty symbol and labels the fallback', async () => {
    mockSimulate.mockResolvedValueOnce('').mockResolvedValueOnce(6);
    const meta = await getTokenMetadata('CONTRACT_EMPTY');
    expect(meta).toEqual({ symbol: 'XLM', decimals: 6, isFallback: true });
  });

  it('falls back decimals to 7 for negative value and labels the fallback', async () => {
    mockSimulate.mockResolvedValueOnce('TOK').mockResolvedValueOnce(-1);
    const meta = await getTokenMetadata('CONTRACT_NEG');
    expect(meta).toEqual({ symbol: 'TOK', decimals: 7, isFallback: true });
  });

  it('accepts bigint decimals returned by older Soroban RPC payloads', async () => {
    mockSimulate.mockResolvedValueOnce('XLM').mockResolvedValueOnce(7n);
    await expect(getTokenMetadata('CONTRACT_BIGINT')).resolves.toEqual({
      symbol: 'XLM',
      decimals: 7,
      isFallback: false,
    });
  });

  it('dedupes concurrent reads for the same token into one symbol/decimals pair', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mockSimulate.mockImplementation(async (_id: string, method: string) => {
      await gate;
      return method === 'symbol' ? 'USDC' : 6;
    });

    const first = getTokenMetadata('CONTRACT_DEDUPE');
    const second = getTokenMetadata('CONTRACT_DEDUPE');
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(a).toEqual({ symbol: 'USDC', decimals: 6, isFallback: false });
    expect(b).toEqual(a);
    expect(mockSimulate).toHaveBeenCalledTimes(2);
    expect(mockSimulate).toHaveBeenCalledWith('CONTRACT_DEDUPE', 'symbol');
    expect(mockSimulate).toHaveBeenCalledWith('CONTRACT_DEDUPE', 'decimals');
  });

  it('caches the fallback so simulate is not called again', async () => {
    mockSimulate.mockRejectedValue(new Error('fail'));
    await getTokenMetadata('CONTRACT_FALLBACK');
    await getTokenMetadata('CONTRACT_FALLBACK');
    expect(mockSimulate).toHaveBeenCalledTimes(2); // only first attempt
  });
});
