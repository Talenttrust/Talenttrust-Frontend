let installed = false;

/** Load the mock only when explicitly enabled in a browser. */
export async function ensureMockFetch(): Promise<void> {
  if (installed || process.env.NEXT_PUBLIC_MOCK_API !== '1' || typeof window === 'undefined') return;
  const { installMockFetch } = await import('@/mock/installMockFetch');
  installMockFetch();
  installed = true;
}
