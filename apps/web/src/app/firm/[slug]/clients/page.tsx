'use client';
import { CLIENT_TYPE_LABEL, type ClientsResponse } from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pager } from '@/components/ui/pager';
import { api } from '@/lib/api';

export default function ClientsPage() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const clients = useQuery({
    queryKey: ['clients', 'list', search, page],
    queryFn: () => api<ClientsResponse>(`/clients?q=${encodeURIComponent(search)}&page=${page}`),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-evergreen">Clients</h1>
        <Button asChild>
          <Link href="/clients/new">Add client</Link>
        </Button>
      </header>

      <div className="space-y-1.5">
        <Label htmlFor="client-search">Search by name or phone</Label>
        <Input id="client-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {clients.error ? <Alert>{errorText(clients.error, 'Could not load clients.')}</Alert> : null}
      {clients.data && clients.data.clients.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-white/60 p-5 text-sm text-muted-foreground">
          {search ? `No clients match “${search}”.` : 'No clients yet. Add your first client to open a case for them.'}
        </p>
      ) : null}
      {clients.data?.clients.length ? (
        <ul className="divide-y rounded-lg border bg-white">
          {clients.data.clients.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
              <div className="min-w-0">
                <Link href={`/clients/${c.id}`} className="font-medium text-emerald-strong hover:underline">
                  {c.name}
                </Link>
                <p className="text-sm text-muted-foreground">
                  {[CLIENT_TYPE_LABEL[c.type], c.phone, c.email].filter(Boolean).join(' · ')}
                </p>
              </div>
              <span className="text-sm text-muted-foreground">
                {c.caseCount} {c.caseCount === 1 ? 'case' : 'cases'}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Pager page={page} hasMore={!!clients.data?.hasMore} onPage={setPage} />
    </div>
  );
}
