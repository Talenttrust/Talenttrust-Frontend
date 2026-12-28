import { describe, expect, it } from 'vitest';
import { createMockApi } from '@/mock/mockApi';

describe('dashboard lifecycle against the stateful mock API', () => {
  it('preserves state across create, fund, release-all, rate, and dispute/resolve flows', async () => {
    const api = createMockApi({ seed: [] });
    const request = (path: string, body?: unknown) => api.request(`https://mock.test${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const create = await request('/api/v1/contracts', {
      title: 'Lifecycle escrow', client: 'client', freelancer: 'freelancer',
      milestones: [{ title: 'First', amount: 10 }, { title: 'Second', amount: 20 }],
    });
    const created = (await create.json()).data;
    await request(`/api/v1/contracts/${created.id}/deposit`, { amount: 30 });
    await request(`/api/v1/contracts/${created.id}/milestones/0/release`, {});
    await request(`/api/v1/contracts/${created.id}/milestones/1/release`, {});
    expect((await (await request(`/api/v1/contracts/${created.id}`)).json()).data.status).toBe('Completed');
    await request(`/api/v1/contracts/${created.id}/reputation`, { rating: 5 });

    const second = (await (await request('/api/v1/contracts', {
      title: 'Disputed escrow', client: 'client', freelancer: 'freelancer', milestones: [{ title: 'Work', amount: 5 }],
    })).json()).data;
    await request(`/api/v1/contracts/${second.id}/dispute`, { raisedBy: 'freelancer', reason: 'Needs review' });
    await request(`/api/v1/contracts/${second.id}/resolve`, { freelancerBps: 5000 });
    const snapshot = (await (await request('/api/v1/contracts')).json()).data;
    expect(snapshot.map((contract: { status: string }) => contract.status)).toEqual(['Completed', 'Resolved']);
  });
});
