import { afterEach, describe, expect, it, vi } from 'vitest';
import * as freighterApi from '@stellar/freighter-api';
import * as freighter from '../freighter';
import { isTransactionCancelled } from '../transaction';

vi.mock('@stellar/freighter-api', () => ({
  getAddress: vi.fn(),
  getNetworkDetails: vi.fn(),
  signTransaction: vi.fn(),
  isConnected: vi.fn(),
  getNetwork: vi.fn(),
  requestAccess: vi.fn(),
  isAllowed: vi.fn(),
}));

const api = vi.mocked(freighterApi);

describe('single Freighter adapter', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  describe('SSR guards', () => {
    it('avoids Freighter calls and returns safe empty results without window', async () => {
      vi.stubGlobal('window', undefined);

      expect(await freighter.isInstalled()).toBe(false);
      expect(await freighter.isAllowed()).toBe(false);
      expect(await freighter.getAddress()).toBeNull();
      expect(await freighter.getNetworkDetails()).toMatchObject({
        network: '',
        networkPassphrase: '',
        error: { code: 'ssr', message: 'SSR: window not available' },
      });
      expect(await freighter.requestAccess()).toEqual({
        address: '',
        error: { code: 'ssr', message: 'SSR: window not available' },
      });
      await expect(
        freighter.signTransaction('xdr', { networkPassphrase: 'Test SDF Network ; September 2015' }),
      ).rejects.toMatchObject({ code: 'ssr' });

      expect(api.isConnected).not.toHaveBeenCalled();
      expect(api.isAllowed).not.toHaveBeenCalled();
      expect(api.getAddress).not.toHaveBeenCalled();
      expect(api.getNetworkDetails).not.toHaveBeenCalled();
      expect(api.requestAccess).not.toHaveBeenCalled();
      expect(api.signTransaction).not.toHaveBeenCalled();
    });
  });

  describe('installed and allowed checks', () => {
    it('reports installed only when isConnected returns true', async () => {
      api.isConnected.mockResolvedValueOnce({ isConnected: true } as never);
      expect(await freighter.isInstalled()).toBe(true);

      api.isConnected.mockResolvedValueOnce({ isConnected: false } as never);
      expect(await freighter.isInstalled()).toBe(false);
    });

    it('returns false when Freighter is not installed or throws', async () => {
      api.isConnected.mockResolvedValueOnce({
        isConnected: false,
        error: { message: 'Freighter is not installed' },
      } as never);
      expect(await freighter.isInstalled()).toBe(false);

      api.isConnected.mockRejectedValueOnce(new Error('no extension'));
      expect(await freighter.isInstalled()).toBe(false);
    });

    it('reports allowed from isAllowed and tolerates errors', async () => {
      api.isAllowed.mockResolvedValueOnce({ isAllowed: true } as never);
      expect(await freighter.isAllowed()).toBe(true);

      api.isAllowed.mockRejectedValueOnce(new Error('locked'));
      expect(await freighter.isAllowed()).toBe(false);
    });
  });

  describe('address and network details', () => {
    it('returns the address string or null', async () => {
      api.getAddress.mockResolvedValueOnce({ address: 'GABC' } as never);
      expect(await freighter.getAddress()).toBe('GABC');

      api.getAddress.mockResolvedValueOnce('GDEF' as never);
      expect(await freighter.getAddress()).toBe('GDEF');

      api.getAddress.mockResolvedValueOnce({ address: '', error: { message: 'not connected' } } as never);
      expect(await freighter.getAddress()).toBeNull();

      api.getAddress.mockRejectedValueOnce(new Error('not connected'));
      expect(await freighter.getAddress()).toBeNull();
    });

    it('returns network details when available', async () => {
      api.getNetworkDetails.mockResolvedValueOnce({
        network: 'TESTNET',
        networkPassphrase: 'Test SDF Network ; September 2015',
        sorobanRpcUrl: 'https://rpc.example.com',
      } as never);

      await expect(freighter.getNetworkDetails()).resolves.toEqual({
        network: 'TESTNET',
        networkPassphrase: 'Test SDF Network ; September 2015',
        sorobanRpcUrl: 'https://rpc.example.com',
      });
    });

    it('does not default to testnet when the network lookup fails', async () => {
      api.getNetworkDetails.mockRejectedValueOnce(new Error('Extension unavailable'));
      const thrown = await freighter.getNetworkDetails();
      expect(thrown).toMatchObject({
        network: '',
        networkPassphrase: '',
        error: { code: 'network-lookup-failed', message: 'Extension unavailable' },
      });

      api.getNetworkDetails.mockResolvedValueOnce({
        network: '',
        networkPassphrase: '',
      } as never);
      const empty = await freighter.getNetworkDetails();
      expect(empty.networkPassphrase).toBe('');
      expect(empty.error?.code).toBe('network-lookup-failed');
    });
  });

  describe('request access', () => {
    it('returns the authorized address', async () => {
      api.requestAccess.mockResolvedValueOnce({ address: 'GABC' } as never);
      await expect(freighter.requestAccess()).resolves.toEqual({ address: 'GABC' });
    });

    it('returns the shared error shape when access fails', async () => {
      api.requestAccess.mockResolvedValueOnce({
        address: '',
        error: { message: 'User rejected access' },
      } as never);
      const result = await freighter.requestAccess();
      expect(result.address).toBe('');
      expect(result.error).toMatchObject({
        code: 'user-rejected',
        message: 'User rejected access',
      });
    });
  });

  describe('signTransaction', () => {
    it('returns the signed XDR', async () => {
      api.signTransaction.mockResolvedValueOnce({ signedTxXdr: 'signed' } as never);
      await expect(
        freighter.signTransaction('xdr', { networkPassphrase: 'foo' }),
      ).resolves.toBe('signed');
      expect(api.signTransaction).toHaveBeenCalledWith('xdr', {
        networkPassphrase: 'foo',
        address: undefined,
      });
    });

    it('throws the shared user-rejection error that isTransactionCancelled recognises', async () => {
      api.signTransaction.mockResolvedValueOnce({
        signedTxXdr: '',
        error: { message: 'User declined access' },
      } as never);

      const error = await freighter
        .signTransaction('xdr', { networkPassphrase: 'foo' })
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(freighter.FreighterError);
      expect(error).toMatchObject({
        code: 'user-rejected',
        name: 'TransactionCancelledError',
        message: 'User declined access',
      });
      expect(isTransactionCancelled(error)).toBe(true);
    });

    it('maps thrown rejections to the same error shape', async () => {
      api.signTransaction.mockRejectedValueOnce(new Error('User rejected the request'));
      await expect(
        freighter.signTransaction('xdr', { networkPassphrase: 'foo' }),
      ).rejects.toMatchObject({ code: 'user-rejected', name: 'TransactionCancelledError' });
    });

    it('throws on an empty signed transaction result', async () => {
      api.signTransaction.mockResolvedValueOnce({} as never);
      await expect(
        freighter.signTransaction('xdr', { networkPassphrase: 'foo' }),
      ).rejects.toMatchObject({
        code: 'empty-signature',
        message: 'Freighter returned an empty signed transaction.',
      });
    });
  });
});
