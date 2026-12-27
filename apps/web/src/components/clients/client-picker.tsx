'use client';
import type { ClientsResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

export interface PickedClient {
  id: string;
  name: string;
}

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Search-and-pick for a client by name or phone. Shows the chosen client with a "Change" button,
 * so it stays usable on a phone with hundreds of clients.
 */
export function ClientPicker({
  id,
  value,
  onChange,
  invalid,
  allowClear,
  listWhenEmpty = true,
}: {
  id: string;
  value: PickedClient | null;
  onChange: (c: PickedClient | null) => void;
  invalid?: boolean;
  allowClear?: boolean;
  /** Show the first clients before anything is typed (handy in forms, noisy in filters). */
  listWhenEmpty?: boolean;
}) {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const listId = useId();
  const results = useQuery({
    queryKey: ['clients', 'pick', search],
    queryFn: () => api<ClientsResponse>(`/clients?q=${encodeURIComponent(search)}`),
    enabled: !value && (listWhenEmpty || !!search),
  });

  if (value) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-2 rounded-md border bg-white px-3">
        <span className="truncate font-medium">{value.name}</span>
        <Button type="button" variant="link" onClick={() => onChange(null)}>
          {allowClear ? 'Clear' : 'Change'}
        </Button>
      </div>
    );
  }

  const clients = results.data?.clients.slice(0, 8) ?? [];
  const showList = listWhenEmpty || !!search;
  return (
    <div className="space-y-2">
      <Input
        id={id}
        type="search"
        placeholder="Search by name or phone"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-invalid={invalid}
        aria-controls={listId}
        autoComplete="off"
      />
      {showList ? (
        <ul
          id={listId}
          className="max-h-64 divide-y overflow-auto rounded-md border bg-white"
          aria-label="Matching clients"
        >
          {results.isLoading ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>
          ) : null}
          {results.data && clients.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              No clients match “{search}”.
            </li>
          ) : null}
          {clients.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onChange({ id: c.id, name: c.name })}
                className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <span className="font-medium">{c.name}</span>
                {c.phone ? <span className="text-xs text-muted-foreground">{c.phone}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
