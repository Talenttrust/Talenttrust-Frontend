import { getEscrow } from '@/lib/escrowMetadata';
import { notFound } from 'next/navigation';
import { EscrowOverview } from '@/components/escrow/EscrowOverview';

export { generateMetadata } from '@/lib/escrowMetadata';

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isSafeInteger(numericId) || numericId <= 0 || String(numericId) !== id) notFound();

  const contract = await getEscrow(numericId);
  return <EscrowOverview id={numericId} initialContract={contract ?? undefined} />;
}
