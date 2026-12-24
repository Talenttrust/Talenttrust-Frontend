import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidencePanel } from './EvidencePanel';

const CLIENT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const FREELANCER = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const STRANGER = 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
const HASH = 'aa'.repeat(32);
const OTHER_HASH = 'bb'.repeat(32);
const TX_HASH = 'c'.repeat(64);

const mockGetContract = vi.fn();
const mockGetEvidence = vi.fn();
const mockBuildSubmitEvidenceTx = vi.fn();
const mockSimulateSignSubmit = vi.fn();
const mockHashFile = vi.fn();

let wallet: { address: string | null } = { address: CLIENT };

vi.mock('@/components/wallet/WalletProvider', () => ({
  useOptionalWallet: () => wallet,
}));

vi.mock('@/lib/stellar/escrow', () => ({
  getContract: (...args: unknown[]) => mockGetContract(...args),
  getEvidence: (...args: unknown[]) => mockGetEvidence(...args),
  buildSubmitEvidenceTx: (...args: unknown[]) => mockBuildSubmitEvidenceTx(...args),
}));

vi.mock('@/lib/stellar/submit', () => ({
  simulateSignSubmit: (...args: unknown[]) => mockSimulateSignSubmit(...args),
}));

vi.mock('@/lib/evidence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/evidence')>();
  return {
    ...actual,
    hashFile: (...args: unknown[]) => mockHashFile(...args),
  };
});

const disputedEscrow = {
  id: 1684,
  status: 'Disputed',
  client: CLIENT,
  freelancer: FREELANCER,
};

function evidenceEntry(submitter: string, hash: string, at = 1_700_000_000) {
  return { submitter, evidenceHash: hash, submittedAt: at };
}

async function renderPanel() {
  render(<EvidencePanel contractId={1684} />);
  await waitFor(() => expect(mockGetContract).toHaveBeenCalledWith(1684));
  await waitFor(() => expect(screen.queryByText('Loading evidence…')).not.toBeInTheDocument());
}

async function uploadFile(label: string, name: string) {
  const input = screen.getByLabelText(label);
  await userEvent.upload(input, new File(['evidence body'], name, { type: 'application/pdf' }));
}

beforeEach(() => {
  wallet = { address: CLIENT };
  mockGetContract.mockReset().mockResolvedValue(disputedEscrow);
  mockGetEvidence.mockReset().mockResolvedValue([]);
  mockBuildSubmitEvidenceTx.mockReset().mockResolvedValue({ xdr: 'XDR', networkPassphrase: 'Test SDF Network ; September 2015' });
  mockSimulateSignSubmit.mockReset().mockImplementation(async (_xdr: string, _address: string, onStatus?: (s: string) => void) => {
    onStatus?.('submitting');
    return TX_HASH;
  });
  mockHashFile.mockReset().mockResolvedValue(HASH);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('EvidencePanel listing', () => {
  it('lists the digests already submitted with submitter and time', async () => {
    mockGetEvidence.mockResolvedValue([
      evidenceEntry(CLIENT, HASH, 1_700_000_000),
      evidenceEntry(FREELANCER, OTHER_HASH, 1_700_000_500),
    ]);

    await renderPanel();

    expect(mockGetEvidence).toHaveBeenCalledWith(1684);
    expect(screen.getByText('Submitted (2)')).toBeInTheDocument();
    const hashes = screen.getAllByTestId('evidence-hash').map((node) => node.textContent);
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toContain('aaaa');
    expect(hashes[1]).toContain('bbbb');
  });

  it('shows an empty state before any evidence is attached', async () => {
    await renderPanel();
    expect(screen.getByText(/No evidence has been attached to this dispute yet/i)).toBeInTheDocument();
  });

  it('keeps the list visible when submitting is not allowed', async () => {
    wallet = { address: STRANGER };
    mockGetEvidence.mockResolvedValue([evidenceEntry(CLIENT, HASH)]);

    await renderPanel();

    expect(screen.getByText('Submitted (1)')).toBeInTheDocument();
    expect(screen.getByText(/Only this escrow’s client and freelancer can attach evidence/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Evidence file')).not.toBeInTheDocument();
  });

  it('reports a load failure and offers a retry', async () => {
    mockGetEvidence.mockRejectedValue(new Error('RPC unavailable'));

    render(<EvidencePanel contractId={1684} />);

    expect(await screen.findByText('RPC unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('EvidencePanel gating', () => {
  it('asks for the client or freelancer wallet when none is connected', async () => {
    wallet = { address: null };
    await renderPanel();
    expect(screen.getByText(/Connect the client or freelancer wallet to attach evidence/i)).toBeInTheDocument();
  });

  it('hides the uploader for a wallet that is not a party', async () => {
    wallet = { address: STRANGER };
    await renderPanel();
    expect(screen.getByText(/Only this escrow’s client and freelancer can attach evidence/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Evidence file')).not.toBeInTheDocument();
  });

  it('hides the uploader while the escrow is not in dispute', async () => {
    mockGetContract.mockResolvedValue({ ...disputedEscrow, status: 'Funded' });
    await renderPanel();
    expect(screen.getByText(/Evidence can only be attached while the escrow is in dispute/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Evidence file')).not.toBeInTheDocument();
  });

  it('lets a freelancer attach evidence on a disputed escrow', async () => {
    wallet = { address: FREELANCER };
    await renderPanel();
    expect(screen.getByLabelText('Evidence file')).toBeInTheDocument();
  });
});

describe('EvidencePanel submission', () => {
  it('hashes the file, shows the digest, and submits after an explicit confirmation', async () => {
    await renderPanel();

    await uploadFile('Evidence file', 'scope.pdf');
    await waitFor(() => expect(screen.getByTestId('picked-hash')).toHaveTextContent(HASH));
    expect(mockHashFile).toHaveBeenCalledTimes(1);
    // Nothing is signed until the user reviews the submission.
    expect(mockBuildSubmitEvidenceTx).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Review submission' }));
    expect(screen.getByText(/It is signed by/i)).toBeInTheDocument();
    expect(mockBuildSubmitEvidenceTx).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Sign and submit' }));

    await waitFor(() =>
      expect(mockBuildSubmitEvidenceTx).toHaveBeenCalledWith(1684, CLIENT, HASH),
    );
    await waitFor(() =>
      expect(mockSimulateSignSubmit).toHaveBeenCalledWith('XDR', CLIENT, expect.any(Function)),
    );
    expect(await screen.findByText(/Evidence submitted in/i)).toBeInTheDocument();
    // The list is refetched once the transaction lands.
    await waitFor(() => expect(mockGetEvidence).toHaveBeenCalledTimes(2));
  });

  it('does not submit when the review step is cancelled', async () => {
    await renderPanel();

    await uploadFile('Evidence file', 'scope.pdf');
    await waitFor(() => expect(screen.getByTestId('picked-hash')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Review submission' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('button', { name: 'Sign and submit' })).not.toBeInTheDocument();
    expect(mockBuildSubmitEvidenceTx).not.toHaveBeenCalled();
    expect(mockSimulateSignSubmit).not.toHaveBeenCalled();
  });

  it('shows the size-cap error for an oversized file without signing', async () => {
    const { EvidenceError } = await import('@/lib/evidence');
    mockHashFile.mockRejectedValueOnce(new EvidenceError('File is too large (12 MB).'));

    await renderPanel();
    await uploadFile('Evidence file', 'huge.mov');

    expect(await screen.findByText(/File is too large/i)).toBeInTheDocument();
    expect(screen.queryByTestId('picked-hash')).not.toBeInTheDocument();
    expect(mockBuildSubmitEvidenceTx).not.toHaveBeenCalled();
  });

  it('surfaces a contract error when the submission is rejected', async () => {
    mockSimulateSignSubmit.mockRejectedValueOnce(
      new Error('InvalidStatus: the escrow is not in dispute.'),
    );

    await renderPanel();
    await uploadFile('Evidence file', 'scope.pdf');
    await waitFor(() => expect(screen.getByTestId('picked-hash')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Review submission' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign and submit' }));

    expect(await screen.findByText(/InvalidStatus/i)).toBeInTheDocument();
    expect(screen.queryByText(/Evidence submitted in/i)).not.toBeInTheDocument();
  });
});

describe('EvidencePanel verification', () => {
  it('confirms a file matches a submitted digest', async () => {
    mockGetEvidence.mockResolvedValue([evidenceEntry(FREELANCER, HASH, 1_700_000_000)]);
    await renderPanel();

    await uploadFile('File to verify', 'scope.pdf');

    expect(await screen.findByText(/Matches evidence submitted by/i)).toBeInTheDocument();
  });

  it('says so when nothing on chain matches the file', async () => {
    mockGetEvidence.mockResolvedValue([evidenceEntry(FREELANCER, OTHER_HASH)]);
    await renderPanel();

    await uploadFile('File to verify', 'altered.pdf');

    expect(await screen.findByText(/No submitted evidence matches altered.pdf/i)).toBeInTheDocument();
  });

  it('reports a hashing error for the verify input', async () => {
    const { EvidenceError } = await import('@/lib/evidence');
    mockHashFile.mockRejectedValueOnce(new EvidenceError('Hashing needs a secure context.'));

    await renderPanel();
    await uploadFile('File to verify', 'scope.pdf');

    expect(await screen.findByText(/Hashing needs a secure context/i)).toBeInTheDocument();
  });
});
