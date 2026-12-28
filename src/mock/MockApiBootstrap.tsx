'use client';

import { useEffect } from 'react';
import { ensureMockFetch } from '@/lib/mockFetch';

export function MockApiBootstrap() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_MOCK_API !== '1') return;
    void ensureMockFetch();
  }, []);
  return null;
}
