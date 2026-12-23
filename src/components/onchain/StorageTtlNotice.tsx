'use client';

import { useEffect, useState } from 'react';
import {
  getEscrowStorageTtl,
  type EscrowStorageTtl,
} from '@/lib/stellar/escrow';
import { formatTtlDays } from '@/lib/stellar/ttl';

/**
 * Shows a warning when the escrow's persistent storage TTL is low, or an error
 * when its ledger entry is archived. The check is best-effort: network errors
 * render nothing so they never block the escrow actions.
 */
export function StorageTtlNotice({ id }: { id: number }) {
  const [status, setStatus] = useState<EscrowStorageTtl | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    getEscrowStorageTtl(id, controller.signal)
      .then((result) => {
        if (active) setStatus(result);
      })
      .catch(() => {
        if (active) setStatus({ state: 'unavailable', detail: 'Escrow storage check failed' });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [id]);

  if (!status) return null;

  if (status.state === 'warning') {
    return (
      <p
        role="status"
        className="alert alert-warning small"
        data-testid="storage-ttl-warning"
      >
        Escrow storage expires in {status.remainingLedgers} ledgers (~
        {formatTtlDays(status.remainingLedgers)} days). Extend the storage TTL
        before it is archived.
      </p>
    );
  }

  if (status.state === 'archived') {
    return (
      <p
        role="alert"
        className="alert alert-error small"
        data-testid="storage-ttl-archived"
      >
        Escrow storage entry is archived or missing. Restore it before taking
        action on this contract.
      </p>
    );
  }

  return null;
}

export default StorageTtlNotice;
