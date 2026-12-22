# WalletProvider & WalletContext

TalentTrust has a single Freighter wallet context: **`WalletProvider` (`src/components/wallet/WalletProvider.tsx`)**. It is mounted in `src/app/layout.tsx`, manages connection state, network verification against `expectedPassphrase()`, auto-reconnect (`tt.wallet.autoconnect`), and powers `WalletButton`, `NetworkGuard` and the on-chain escrow actions (`src/components/onchain/OnChainEscrowActions.tsx` calls `useWallet()`).

The former route-scoped `the on-chain route WalletContext` was merged into this provider.

---

## 1. Global `WalletProvider` (`src/components/wallet/WalletProvider.tsx`)

### File Locations

- Provider & hooks: `src/components/wallet/WalletProvider.tsx`
- UI components: `src/components/wallet/WalletButton.tsx`, `src/components/wallet/NetworkGuard.tsx`
- Freighter adapter: `src/lib/stellar/freighter.ts` (the only Freighter wrapper module)
- Network checks: `src/lib/stellar/network.ts`
- Tests: `src/components/wallet/WalletProvider.test.tsx`, `src/components/wallet/WalletButton.test.tsx`, `src/components/wallet/NetworkGuard.test.tsx`, `src/lib/stellar/__tests__/freighter.test.ts`

### Freighter adapter (`src/lib/stellar/freighter.ts`)

All Freighter access goes through one typed module. The old `freighterWallet.ts` and `createContract/freighter.ts` wrappers were removed, and `WalletProvider`, `submit.ts`, `createContract/*`, `OnchainCreateForm`, `DisputeDialog`, `EscrowDashboard` and `useIsArbiter` import this adapter.

- `isInstalled()` / `isAllowed()` — safe boolean checks.
- `requestAccess()` — returns `{ address, error? }`.
- `getAddress()` — returns the connected address or `null`.
- `getNetworkDetails()` — returns `{ network, networkPassphrase, sorobanRpcUrl?, error? }`. A failed or missing network lookup returns an empty passphrase with `error.code = 'network-lookup-failed'`; it never defaults to testnet.
- `signTransaction(xdr, { networkPassphrase, address? })` — resolves with the signed XDR, or throws a `FreighterError`.

All failures use the shared `{ code, message }` shape. User rejection sets `code = 'user-rejected'` and `name = 'TransactionCancelledError'`, and `isTransactionCancelled()` in `src/lib/stellar/transaction.ts` recognises it. `signTransaction` also throws `empty-signature` when the wallet returns no signed XDR. During SSR (no `window`) the adapter avoids Freighter calls and returns safe empty results.

### State Machine (`WalletState`)

```ts
type WalletState =
  | { type: 'unavailable' }
  | { type: 'disconnected' }
  | { type: 'connecting' }
  | { type: 'connected'; address: string; passphrase: string }
  | { type: 'wrong-network'; address: string; passphrase: string }
  | { type: 'error'; message: string };
```

### Hooks

- `useWallet()` — Returns `{ state, connect, disconnect, refresh }`. Throws if called outside `<WalletProvider>`.
- `useOptionalWallet()` — Returns `{ state, connect, disconnect, refresh }` or `null` when outside `<WalletProvider>`.
