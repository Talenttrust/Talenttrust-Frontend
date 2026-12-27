export type MockStatus = 'Created' | 'Funded' | 'Completed' | 'Disputed' | 'Resolved' | 'Cancelled';

export interface MockMilestone {
  index: number;
  title: string;
  amount: number;
  released: boolean;
}

export interface MockContract {
  id: number;
  title: string;
  client: string;
  freelancer: string;
  token: string;
  milestones: MockMilestone[];
  totalAmount: number;
  fundedAmount: number;
  releasedAmount: number;
  status: MockStatus;
  reputationIssued: boolean;
  dispute?: { raisedBy: string; reason: string; openedAt: string; freelancerBps?: number | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface MockReputation {
  address: string;
  completedContracts: number;
  totalRating: number;
  averageRating: number;
}

export interface MockApiOptions {
  seed?: MockContract[];
  now?: () => Date;
}

export interface MockApiStore {
  request(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  snapshot(): MockContract[];
  reset(seed?: MockContract[]): void;
}

const DEFAULT_NOW = '2026-01-01T00:00:00.000Z';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function error(code: string, message: string, status: number): Response {
  return new Response(JSON.stringify({ error: code, message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function seededContracts(now: string): MockContract[] {
  return [
    {
      id: 1,
      title: 'Deterministic demo escrow',
      client: 'GMOCKCLIENT111111111111111111111111111111111111111111111111111',
      freelancer: 'GMOCKFREELANCER111111111111111111111111111111111111111111111',
      token: 'XLM',
      milestones: [
        { index: 0, title: 'Design', amount: 300, released: false },
        { index: 1, title: 'Build', amount: 700, released: false },
      ],
      totalAmount: 1000,
      fundedAmount: 0,
      releasedAmount: 0,
      status: 'Created',
      reputationIssued: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function parsePath(input: RequestInfo | URL): { path: string; query: URLSearchParams } {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, 'https://mock.talenttrust.local');
  return { path: url.pathname, query: url.searchParams };
}

async function bodyOf(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init?.body) return {};
  if (typeof init.body === 'string') {
    try {
      const value: unknown = JSON.parse(init.body);
      return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function createMockApi(options: MockApiOptions = {}): MockApiStore {
  const clock = options.now ?? (() => new Date(DEFAULT_NOW));
  let contracts = clone(options.seed ?? seededContracts(clock().toISOString()));
  let nextId = Math.max(0, ...contracts.map((contract) => contract.id)) + 1;
  const reputation = new Map<string, MockReputation>();

  const touch = (contract: MockContract): MockContract => {
    contract.updatedAt = clock().toISOString();
    return clone(contract);
  };

  const find = (id: number) => contracts.find((contract) => contract.id === id);

  const failForStatus = (contract: MockContract, allowed: MockStatus[], code = 'invalid_status') => {
    if (!allowed.includes(contract.status)) return error(code, `Contract is ${contract.status}`, 409);
    return null;
  };

  const request = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { path, query } = parsePath(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = await bodyOf(init);
    const match = path.match(/^\/api\/v1\/contracts(?:\/(\d+))?(?:\/(.*))?$/);

    if (path === '/stats' && method === 'GET') {
      const byStatus = Object.fromEntries(['Created', 'Funded', 'Completed', 'Disputed', 'Resolved', 'Cancelled'].map((status) => [status, contracts.filter((c) => c.status === status).length]));
      return json({ contracts: contracts.length, byStatus, totalEscrowed: contracts.reduce((sum, c) => sum + c.fundedAmount - c.releasedAmount, 0), totalReleased: contracts.reduce((sum, c) => sum + c.releasedAmount, 0) });
    }

    if (!match) return error('not_found', 'Mock route not found', 404);
    const id = match[1] ? Number(match[1]) : null;
    const action = match[2];

    if (id === null && method === 'GET') {
      let result = contracts;
      const status = query.get('status');
      const party = query.get('party');
      if (status) result = result.filter((contract) => contract.status === status);
      if (party) result = result.filter((contract) => contract.client === party || contract.freelancer === party);
      return json(clone(result));
    }

    if (id === null && method === 'POST') {
      const milestones = Array.isArray(body.milestones) ? body.milestones : [];
      const normalized = milestones.map((milestone, index) => {
        const item = milestone as Record<string, unknown>;
        return { index, title: String(item.title ?? `Milestone ${index + 1}`), amount: Number(item.amount ?? 0), released: false };
      });
      if (!body.title || !body.client || !body.freelancer || normalized.length === 0 || normalized.some((m) => !Number.isFinite(m.amount) || m.amount <= 0)) {
        return error('invalid_request', 'title, parties, and positive milestones are required', 400);
      }
      const now = clock().toISOString();
      const created: MockContract = { id: nextId++, title: String(body.title), client: String(body.client), freelancer: String(body.freelancer), token: String(body.token ?? 'XLM'), milestones: normalized, totalAmount: normalized.reduce((sum, m) => sum + m.amount, 0), fundedAmount: 0, releasedAmount: 0, status: 'Created', reputationIssued: false, createdAt: now, updatedAt: now };
      contracts = [...contracts, created];
      return json(touch(created), 201);
    }

    if (id === null) return error('not_found', 'Contract not found', 404);
    const contract = find(id);
    if (!contract) return error('contract_not_found', 'Contract not found', 404);
    if (!action && method === 'GET') return json(clone(contract));

    if (method !== 'POST') return error('method_not_allowed', 'Mock route requires POST', 405);
    const release = action?.match(/^milestones\/(\d+)\/release$/);
    if (release) {
      const index = Number(release[1]);
      const statusFailure = failForStatus(contract, ['Created', 'Funded']);
      if (statusFailure) return statusFailure;
      const milestone = contract.milestones[index];
      if (!milestone) return error('milestone_not_found', `Milestone ${index} not found`, 404);
      if (milestone.released) return error('already_released', 'Milestone already released', 409);
      if (contract.fundedAmount - contract.releasedAmount < milestone.amount) return error('insufficient_funds', 'Escrow balance too low for this milestone', 409);
      milestone.released = true;
      contract.releasedAmount += milestone.amount;
      if (contract.milestones.every((item) => item.released)) contract.status = 'Completed';
      return json(touch(contract));
    }
    switch (action) {
      case 'deposit': {
        const statusFailure = failForStatus(contract, ['Created', 'Funded']);
        if (statusFailure) return statusFailure;
        const amount = Number(body.amount);
        if (!Number.isFinite(amount) || amount <= 0) return error('invalid_amount', 'amount must be positive', 400);
        if (contract.fundedAmount + amount > contract.totalAmount) return error('over_funded', 'deposit exceeds contract total', 409);
        contract.fundedAmount += amount;
        contract.status = 'Funded';
        return json(touch(contract));
      }
      case 'dispute': {
        const statusFailure = failForStatus(contract, ['Created', 'Funded']);
        if (statusFailure) return statusFailure;
        const raisedBy = String(body.raisedBy ?? '');
        if (raisedBy !== contract.client && raisedBy !== contract.freelancer) return error('forbidden', 'Only the client or freelancer can open a dispute', 403);
        contract.status = 'Disputed';
        contract.dispute = { raisedBy, reason: String(body.reason ?? 'Dispute opened'), openedAt: clock().toISOString() };
        return json(touch(contract));
      }
      case 'resolve': {
        const statusFailure = failForStatus(contract, ['Disputed'], 'contract_not_disputed');
        if (statusFailure) return statusFailure;
        const freelancerBps = Number(body.freelancerBps);
        if (!Number.isInteger(freelancerBps) || freelancerBps < 0 || freelancerBps > 10000) return error('invalid_split', 'freelancerBps must be an integer between 0 and 10000', 400);
        contract.status = 'Resolved';
        contract.dispute = { ...(contract.dispute ?? { raisedBy: '', reason: '', openedAt: clock().toISOString() }), freelancerBps, resolvedAt: clock().toISOString() };
        return json(touch(contract));
      }
      case 'cancel': {
        const statusFailure = failForStatus(contract, ['Created', 'Funded']);
        if (statusFailure) return statusFailure;
        contract.status = 'Cancelled';
        return json(touch(contract));
      }
      case 'reputation': {
        const statusFailure = failForStatus(contract, ['Completed'], 'contract_not_completed');
        if (statusFailure) return statusFailure;
        if (contract.reputationIssued) return error('already_rated', 'Reputation already issued', 409);
        const rating = Number(body.rating);
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) return error('invalid_rating', 'rating must be an integer from 1 to 5', 400);
        contract.reputationIssued = true;
        const previous = reputation.get(contract.freelancer) ?? { address: contract.freelancer, completedContracts: 0, totalRating: 0, averageRating: 0 };
        previous.completedContracts += 1;
        previous.totalRating += rating;
        previous.averageRating = previous.totalRating / previous.completedContracts;
        reputation.set(contract.freelancer, previous);
        return json(clone(previous));
      }
      default:
        return error('not_found', 'Mock route not found', 404);
    }
  };

  return {
    request,
    snapshot: () => clone(contracts),
    reset(seed = seededContracts(clock().toISOString())) {
      contracts = clone(seed);
      nextId = Math.max(0, ...contracts.map((contract) => contract.id)) + 1;
      reputation.clear();
    },
  };
}
