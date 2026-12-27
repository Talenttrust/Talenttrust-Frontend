import { describe, expect, it } from 'vitest';
import { createMockApi } from '../mockApi';

const read = async (response: Response) => response.json() as Promise<{ data?: any; error?: string }>;

describe('stateful mock API', () => {
  it('keeps a create, fund, release, and rate lifecycle in one store', async () => {
    const api = createMockApi({ now: () => new Date('2026-01-01T00:00:00.000Z'), seed: [] });
    const created = await api.request('https://api.test/api/v1/contracts', { method: 'POST', body: JSON.stringify({ title: 'Build', client: 'client', freelancer: 'freelancer', milestones: [{ title: 'One', amount: 10 }] }) });
    const contract = (await read(created)).data;
    expect(contract.status).toBe('Created');
    await api.request(`https://api.test/api/v1/contracts/${contract.id}/deposit`, { method: 'POST', body: JSON.stringify({ amount: 10 }) });
    const released = await api.request(`https://api.test/api/v1/contracts/${contract.id}/milestones/0/release`, { method: 'POST' });
    expect((await read(released)).data.status).toBe('Completed');
    const rated = await api.request(`https://api.test/api/v1/contracts/${contract.id}/reputation`, { method: 'POST', body: JSON.stringify({ rating: 5 }) });
    expect((await read(rated)).data.averageRating).toBe(5);
    expect(api.snapshot()[0].reputationIssued).toBe(true);
  });

  it('enforces backend error codes and dispute resolution transitions', async () => {
    const api = createMockApi({ seed: [] });
    const created = await api.request('/api/v1/contracts', { method: 'POST', body: JSON.stringify({ title: 'Dispute', client: 'client', freelancer: 'freelancer', milestones: [{ title: 'One', amount: 10 }] }) });
    const id = (await read(created)).data.id;
    const overfunded = await api.request(`/api/v1/contracts/${id}/deposit`, { method: 'POST', body: JSON.stringify({ amount: 11 }) });
    expect(overfunded.status).toBe(409);
    expect((await read(overfunded)).error).toBe('over_funded');
    const dispute = await api.request(`/api/v1/contracts/${id}/dispute`, { method: 'POST', body: JSON.stringify({ raisedBy: 'client', reason: 'Late' }) });
    expect((await read(dispute)).data.status).toBe('Disputed');
    const resolved = await api.request(`/api/v1/contracts/${id}/resolve`, { method: 'POST', body: JSON.stringify({ freelancerBps: 5000 }) });
    expect((await read(resolved)).data.status).toBe('Resolved');
  });

  it('filters the same state for list and computes stats', async () => {
    const api = createMockApi();
    const list = await api.request('/api/v1/contracts?status=Created');
    expect((await read(list)).data).toHaveLength(1);
    const stats = await api.request('/stats');
    expect((await read(stats)).data.byStatus.Created).toBe(1);
  });
});
