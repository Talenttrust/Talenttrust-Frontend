import { createMockApi, type MockApiOptions, type MockApiStore } from './mockApi';

export interface InstalledMockFetch {
  store: MockApiStore;
  restore: () => void;
}


export function installMockFetch(options: MockApiOptions = {}): InstalledMockFetch {
  const store = createMockApi(options);
  const previous = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => store.request(input, init)) as typeof fetch;
  return { store, restore: () => { globalThis.fetch = previous; } };
}
