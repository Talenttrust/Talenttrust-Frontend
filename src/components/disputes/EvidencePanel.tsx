'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useOptionalWallet } from '@/components/wallet/WalletProvider';
import {
  buildSubmitEvidenceTx,
  getContract,
  getEvidence,
  type EvidenceEntry,
  type OnChainEscrow,
} from '@/lib/stellar/escrow';
import { simulateSignSubmit, type TxStatus } from '@/lib/stellar/submit';
import { parseContractError } from '@/lib/stellar/errors';
import {
  MAX_EVIDENCE_BYTES,
  findMatchingHash,
  formatBytes,
  hashFile,
  isEvidenceError,
  shortHash,
} from '@/lib/evidence';

type EvidencePanelProps = {
  contractId: number;
  /** Re-render hook for callers that already refreshed the escrow. */
  onSubmitted?: (txHash: string) => void;
};

type PickedFile = {
  name: string;
  size: number;
  hash: string;
};

const STATUS_LABEL: Record<TxStatus, string> = {
  idle: '',
  simulating: 'Simulating transaction…',
  awaiting_signature: 'Waiting for your wallet signature…',
  submitting: 'Submitting to the network…',
  confirmed: 'Evidence submitted.',
  error: '',
};

function errorMessage(cause: unknown, fallback: string): string {
  if (isEvidenceError(cause)) return cause.message;
  if (cause instanceof Error && cause.message) return cause.message;
  try {
    return parseContractError(cause);
  } catch {
    return fallback;
  }
}

function whenLabel(seconds: number): string {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return 'unknown time';
  return date.toLocaleString();
}

/**
 * Dispute evidence panel.
 *
 * Files are hashed in the browser with SHA-256 and only the 32-byte digest is
 * sent on-chain (`submit_evidence`), so the file itself never leaves the
 * device. The panel lists every digest already submitted for the escrow and
 * lets anyone drop a file in to check whether it matches a submitted entry.
 */
export function EvidencePanel({ contractId, onSubmitted }: EvidencePanelProps) {
  const wallet = useOptionalWallet();
  const address = wallet?.address ?? null;
  const baseId = useId();

  const [escrow, setEscrow] = useState<OnChainEscrow | null>(null);
  const [entries, setEntries] = useState<EvidenceEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [hashing, setHashing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<TxStatus>('idle');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedTx, setSubmittedTx] = useState<string | null>(null);

  const [verified, setVerified] = useState<{ name: string; hash: string } | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);

  const uploadRef = useRef<HTMLInputElement>(null);
  const verifyRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    Promise.all([getContract(contractId), getEvidence(contractId)])
      .then(([nextEscrow, nextEntries]) => {
        if (!active) return;
        setEscrow(nextEscrow);
        setEntries(nextEntries);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setLoadError(errorMessage(cause, 'Unable to load dispute evidence.'));
        setEntries([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [contractId, reloadKey]);

  const refresh = useCallback(() => setReloadKey((key) => key + 1), []);

  const isDisputed = escrow?.status === 'Disputed';
  const isParty = Boolean(
    address && escrow && (address === escrow.client || address === escrow.freelancer),
  );

  let gate: string | null = null;
  if (!address) {
    gate = 'Connect the client or freelancer wallet to attach evidence. You can still check a file below.';
  } else if (!isParty) {
    gate = 'Only this escrow’s client and freelancer can attach evidence.';
  } else if (!isDisputed) {
    gate = 'Evidence can only be attached while the escrow is in dispute.';
  }
  const canSubmit = gate === null && !hashing && status !== 'simulating'
    && status !== 'awaiting_signature' && status !== 'submitting';

  const pickFile = async (file: File) => {
    setPickError(null);
    setSubmitError(null);
    setSubmittedTx(null);
    setConfirming(false);
    setPicked(null);
    setHashing(true);
    try {
      const hash = await hashFile(file);
      setPicked({ name: file.name, size: file.size, hash });
    } catch (cause) {
      setPickError(errorMessage(cause, 'Unable to hash this file.'));
    } finally {
      setHashing(false);
    }
  };

  const submit = async () => {
    if (!picked || !address) return;
    setSubmitError(null);
    setStatus('simulating');
    try {
      const built = await buildSubmitEvidenceTx(contractId, address, picked.hash);
      const txHash = await simulateSignSubmit(built.xdr, address, (next) => setStatus(next));
      setStatus('confirmed');
      setSubmittedTx(txHash);
      setPicked(null);
      setConfirming(false);
      if (uploadRef.current) uploadRef.current.value = '';
      onSubmitted?.(txHash);
      refresh();
    } catch (cause) {
      setStatus('error');
      setSubmitError(errorMessage(cause, 'Could not submit this evidence.'));
    }
  };

  const verify = async (file: File) => {
    setVerifyError(null);
    setVerified(null);
    setVerifyBusy(true);
    try {
      const hash = await hashFile(file);
      setVerified({ name: file.name, hash });
    } catch (cause) {
      setVerifyError(errorMessage(cause, 'Unable to hash this file.'));
    } finally {
      setVerifyBusy(false);
    }
  };

  const match = verified ? findMatchingHash(verified.hash, entries.map((entry) => entry.evidenceHash)) : null;
  const matchedEntry = match ? entries.find((entry) => entry.evidenceHash === match) ?? null : null;
  const busy = status === 'simulating' || status === 'awaiting_signature' || status === 'submitting';

  return (
    <section className="card stack" aria-labelledby={`${baseId}-heading`} data-testid="evidence-panel">
      <div>
        <h2 id={`${baseId}-heading`}>Evidence</h2>
        <p className="small muted">
          Files stay on your device: only their SHA-256 digest is submitted on-chain and listed
          below. Files up to {formatBytes(MAX_EVIDENCE_BYTES)} are accepted.
        </p>
      </div>

      {loading && (
        <p role="status" className="small muted">
          Loading evidence…
        </p>
      )}

      {loadError && !loading && (
        <div role="alert" className="alert alert-error stack">
          <p className="small">{loadError}</p>
          <div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={refresh}>
              Try again
            </button>
          </div>
        </div>
      )}

      {!loading && !loadError && (
        <div className="stack">
          <h3>Submitted ({entries.length})</h3>
          {entries.length === 0 ? (
            <p role="status" className="small muted">
              No evidence has been attached to this dispute yet.
            </p>
          ) : (
            <ul className="evidence-list" aria-label="Submitted evidence">
              {entries.map((entry, index) => (
                <li key={`${entry.evidenceHash}-${index}`} className="stack">
                  <code data-testid="evidence-hash" title={entry.evidenceHash}>
                    {shortHash(entry.evidenceHash)}
                  </code>
                  <span className="small muted">
                    <span className="mono">{shortHash(entry.submitter, 6, 6)}</span>
                    {' · '}
                    <time dateTime={new Date(entry.submittedAt * 1000).toISOString()}>
                      {whenLabel(entry.submittedAt)}
                    </time>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="stack">
        <h3>Attach evidence</h3>
        {gate ? (
          <p className="small muted">{gate}</p>
        ) : (
          <>
            <label className="small" htmlFor={`${baseId}-file`}>
              Evidence file
            </label>
            <input
              id={`${baseId}-file`}
              ref={uploadRef}
              type="file"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void pickFile(file);
              }}
            />
            <p className="small muted" aria-live="polite">
              {hashing && 'Hashing…'}
              {!hashing && picked && `${picked.name} · ${formatBytes(picked.size)}`}
            </p>
            {pickError && (
              <p role="alert" className="small" style={{ color: 'var(--danger, #b00020)' }}>
                {pickError}
              </p>
            )}

            {picked && !confirming && (
              <div className="stack">
                <p className="small">
                  SHA-256: <code data-testid="picked-hash">{picked.hash}</code>
                </p>
                <div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!canSubmit}
                    onClick={() => setConfirming(true)}
                  >
                    Review submission
                  </button>
                </div>
              </div>
            )}

            {picked && confirming && (
              <div className="stack" role="group" aria-label="Confirm evidence submission">
                <p className="small">
                  Submit digest <code>{shortHash(picked.hash)}</code> for escrow #{contractId}? It is
                  signed by <span className="mono">{shortHash(address ?? '', 6, 6)}</span> and cannot
                  be withdrawn.
                </p>
                <div className="row">
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void submit()}>
                    Sign and submit
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        <p className="small muted" role="status" aria-live="polite">
          {busy ? STATUS_LABEL[status] : ''}
          {!busy && status === 'confirmed' && submittedTx
            ? `Evidence submitted in ${shortHash(submittedTx, 8, 8)}.`
            : ''}
        </p>

        {submitError && (
          <p role="alert" className="small" style={{ color: 'var(--danger, #b00020)' }}>
            {submitError}
          </p>
        )}
      </div>

      <div className="stack">
        <h3>Check a file</h3>
        <p className="small muted">
          Drop the original file here to confirm it is the one listed above.
        </p>
        <label className="small" htmlFor={`${baseId}-check`}>
          File to verify
        </label>
        <input
          id={`${baseId}-check`}
          ref={verifyRef}
          type="file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void verify(file);
          }}
        />
        <p className="small" role="status" aria-live="polite">
          {verifyBusy && 'Hashing…'}
          {!verifyBusy && verified && match && matchedEntry
            ? `Matches evidence submitted by ${shortHash(matchedEntry.submitter, 6, 6)} on ${whenLabel(matchedEntry.submittedAt)}.`
            : ''}
          {!verifyBusy && verified && !match
            ? `No submitted evidence matches ${verified.name} (SHA-256 ${shortHash(verified.hash)}).`
            : ''}
        </p>
        {verifyError && (
          <p role="alert" className="small" style={{ color: 'var(--danger, #b00020)' }}>
            {verifyError}
          </p>
        )}
      </div>
    </section>
  );
}

export default EvidencePanel;
