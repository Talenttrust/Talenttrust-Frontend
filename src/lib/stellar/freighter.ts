/**
 * Single adapter over `@stellar/freighter-api`.
 *
 * Every Freighter call in the app goes through this module. It keeps one typed
 * API and one error shape, is safe during SSR (no `window` returns an empty
 * result), and never falls back to testnet when the wallet network cannot be
 * read.
 */

let _freighter: typeof import('@stellar/freighter-api') | null = null;
async function freighter() {
  if (!_freighter) {
    _freighter = await import('@stellar/freighter-api');
  }
  return _freighter;
}

export type FreighterErrorCode =
  | 'ssr'
  | 'not-installed'
  | 'not-allowed'
  | 'user-rejected'
  | 'network-lookup-failed'
  | 'empty-signature'
  | 'unavailable';

export interface FreighterFailure {
  code: FreighterErrorCode;
  message: string;
}

export class FreighterError extends Error implements FreighterFailure {
  readonly code: FreighterErrorCode;

  constructor(code: FreighterErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
    // isTransactionCancelled() recognises this name, so wallet rejections are
    // treated as cancellations everywhere in the submission pipeline.
    this.name = code === 'user-rejected' ? 'TransactionCancelledError' : 'FreighterError';
  }
}

export interface WalletAddressResult {
  address: string;
  error?: FreighterFailure;
}

export interface NetworkDetails {
  network: string;
  networkPassphrase: string;
  sorobanRpcUrl?: string;
  error?: FreighterFailure;
}

export interface SignTransactionOptions {
  networkPassphrase: string;
  address?: string;
}

interface FreighterApiError {
  message?: unknown;
  code?: unknown;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function isUserRejectionMessage(message: string): boolean {
  return /declin|reject|cancel|denied/i.test(message);
}

function errorMessage(err: unknown, fallback = 'Freighter request failed.'): string {
  if (typeof err === 'string' && err.trim()) return err;
  if (err && typeof err === 'object') {
    const value = err as { message?: unknown; error?: unknown };
    if (typeof value.message === 'string' && value.message.trim()) return value.message;
    if (typeof value.error === 'string' && value.error.trim()) return value.error;
    if (value.error && typeof value.error === 'object') {
      const nested = (value.error as FreighterApiError).message;
      if (typeof nested === 'string' && nested.trim()) return nested;
    }
  }
  return fallback;
}

function toFailure(err: unknown, fallbackCode: FreighterErrorCode): FreighterFailure {
  const message = errorMessage(err);
  return {
    code: isUserRejectionMessage(message)
      ? 'user-rejected'
      : fallbackCode,
    message,
  };
}

function toFreighterError(err: unknown, fallbackCode: FreighterErrorCode): FreighterError {
  const failure = toFailure(err, fallbackCode);
  return new FreighterError(failure.code, failure.message, { cause: err });
}

/** Check whether the Freighter extension is installed. Safe during SSR. */
export async function isInstalled(): Promise<boolean> {
  if (!isBrowser()) return false;
  try {
    const f = await freighter();
    const result = (await f.isConnected()) as { isConnected?: boolean; error?: FreighterApiError };
    if (result?.error) return false;
    return Boolean(result?.isConnected);
  } catch {
    return false;
  }
}

/** Check whether this site is allowed to read the wallet. Safe during SSR. */
export async function isAllowed(): Promise<boolean> {
  if (!isBrowser()) return false;
  try {
    const f = await freighter();
    const result = (await f.isAllowed()) as { isAllowed?: boolean; error?: FreighterApiError };
    if (result?.error) return false;
    return Boolean(result?.isAllowed);
  } catch {
    return false;
  }
}

/**
 * Request wallet access, prompting the user to authorize this site.
 * Returns an empty address with a typed error on SSR or failure.
 */
export async function requestAccess(): Promise<WalletAddressResult> {
  if (!isBrowser()) {
    return { address: '', error: { code: 'ssr', message: 'SSR: window not available' } };
  }
  try {
    const f = await freighter();
    const result = (await f.requestAccess()) as {
      address?: string;
      error?: FreighterApiError;
    };
    if (result?.error) {
      return { address: '', error: toFailure(result.error, 'unavailable') };
    }
    if (!result?.address) {
      return {
        address: '',
        error: { code: 'unavailable', message: 'Freighter did not return a wallet address.' },
      };
    }
    return { address: result.address };
  } catch (err) {
    return { address: '', error: toFailure(err, 'unavailable') };
  }
}

/**
 * Return the connected Stellar public key, or null when not connected,
 * unavailable or running during SSR.
 */
export async function getAddress(): Promise<string | null> {
  if (!isBrowser()) return null;
  try {
    const f = await freighter();
    const result = (await f.getAddress()) as
      | string
      | { address?: string; error?: FreighterApiError }
      | null
      | undefined;
    if (typeof result === 'string') return result || null;
    if (result?.error) return null;
    const address = result?.address;
    return typeof address === 'string' && address ? address : null;
  } catch {
    return null;
  }
}

/**
 * Read the wallet's network details. Never assumes testnet: if the lookup
 * fails or the passphrase is missing, `networkPassphrase` is an empty string
 * and `error` describes the failure.
 */
export async function getNetworkDetails(): Promise<NetworkDetails> {
  if (!isBrowser()) {
    return {
      network: '',
      networkPassphrase: '',
      error: { code: 'ssr', message: 'SSR: window not available' },
    };
  }
  try {
    const f = await freighter();
    const result = (await f.getNetworkDetails()) as {
      network?: string;
      networkPassphrase?: string;
      sorobanRpcUrl?: string;
      error?: FreighterApiError;
    };
    if (result?.error) {
      const failure = toFailure(result.error, 'network-lookup-failed');
      return { network: result.network ?? '', networkPassphrase: '', error: failure };
    }
    if (!result?.networkPassphrase) {
      return {
        network: result?.network ?? '',
        networkPassphrase: '',
        error: {
          code: 'network-lookup-failed',
          message: 'Unable to read wallet network passphrase.',
        },
      };
    }
    return {
      network: result.network ?? '',
      networkPassphrase: result.networkPassphrase,
      ...(result.sorobanRpcUrl ? { sorobanRpcUrl: result.sorobanRpcUrl } : {}),
    };
  } catch (err) {
    const failure = toFailure(err, 'network-lookup-failed');
    return { network: '', networkPassphrase: '', error: failure };
  }
}

/**
 * Sign a base64-encoded XDR transaction envelope.
 *
 * Resolves with the signed XDR. User rejection throws a `FreighterError` with
 * code `user-rejected` (name `TransactionCancelledError`), which
 * `isTransactionCancelled()` in `transaction.ts` recognises. An empty wallet
 * result throws `empty-signature` instead of returning an empty string.
 */
export async function signTransaction(
  xdr: string,
  opts: SignTransactionOptions,
): Promise<string> {
  if (!isBrowser()) {
    throw new FreighterError('ssr', 'SSR: window not available');
  }

  const f = await freighter();
  let result:
    | string
    | { signedTxXdr?: unknown; error?: FreighterApiError }
    | null
    | undefined;

  try {
    result = (await f.signTransaction(xdr, {
      networkPassphrase: opts.networkPassphrase,
      address: opts.address,
    })) as typeof result;
  } catch (err) {
    throw toFreighterError(err, 'unavailable');
  }

  if (result && typeof result === 'object' && result.error) {
    throw toFreighterError(result.error, 'unavailable');
  }

  const signed =
    typeof result === 'string'
      ? result
      : (result as { signedTxXdr?: unknown } | null | undefined)?.signedTxXdr;

  if (typeof signed !== 'string' || !signed) {
    throw new FreighterError(
      'empty-signature',
      'Freighter returned an empty signed transaction.',
    );
  }

  return signed;
}
