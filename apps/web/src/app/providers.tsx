'use client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Toaster } from '@/components/ui/toaster';
import { ApiError } from '@/lib/api-error';
import { useTrackNavigation } from '@/lib/navigation';

export function Providers({ children }: { children: React.ReactNode }) {
  useTrackNavigation();
  const [client] = useState(() => {
    // The firm was closed while someone was using it: reload the current firm, so the layout
    // swaps the app for the closed screen.
    const onError = (err: unknown) => {
      if (err instanceof ApiError && err.code === 'FIRM_CLOSED')
        void qc.invalidateQueries({ queryKey: ['firm', 'current'] });
    };
    const qc: QueryClient = new QueryClient({
      queryCache: new QueryCache({ onError }),
      mutationCache: new MutationCache({ onError }),
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
        },
      },
    });
    return qc;
  });
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster />
    </QueryClientProvider>
  );
}
