import type { Metadata } from 'next';
import Link from 'next/link';
import { WalletProvider } from '@/components/wallet/WalletProvider';
import OnChainEscrowList from '@/components/onchain/OnChainEscrowList';

export const metadata: Metadata = { title: 'On-chain Escrows' };

export default function OnChainEscrowIndexPage() {
  return (
    <WalletProvider>
      <div className="container" style={{ maxWidth: 760 }}>
        <div className="page-head">
          <h1>On-chain escrows</h1>
          <p className="muted">
            Browse escrows stored directly on the Stellar network, keyed by your connected wallet.
          </p>
        </div>
        <OnChainEscrowList />
        <nav className="actions" aria-label="Related pages" style={{ marginTop: 20 }}>
          <Link href="/contracts" className="btn btn-secondary">
            Back to escrows
          </Link>
        </nav>
      </div>
    </WalletProvider>
  );
}
