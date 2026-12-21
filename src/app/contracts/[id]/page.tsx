import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EscrowOverview } from '@/components/escrow/EscrowOverview';
import { parseEscrowIdParam } from '@/lib/routeParams';

export const metadata: Metadata = { title: 'Escrow overview' };

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const numericId = parseEscrowIdParam(id);
  if (numericId === null) notFound();

  return <EscrowOverview id={numericId} />;
}