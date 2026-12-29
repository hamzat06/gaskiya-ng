'use client';
import { CLIENT_TYPE_LABEL, type ClientsResponse } from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus, Search, Users } from 'lucide-react';
import Link from 'next/link';
import { useReadOnly } from '@/components/firm/firm-context';
import { useEffect, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { ClientAvatar } from '@/components/clients/client-avatar';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { ListCard } from '@/components/ui/list';
import { ExportButton } from '@/components/exports/export-button';
import { PageHeader } from '@/components/ui/page-header';
import { Pager } from '@/components/ui/pager';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';

export default function ClientsPage() {
  const readOnly = useReadOnly();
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
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Clients"
        description="Everyone in the firm can see clients. Their cases follow who is assigned."
        actions={
          <>
            <ExportButton
              kind="CLIENTS"
              filters={new URLSearchParams(search ? { q: search } : {})}
            />
            {readOnly ? null : (
              <Button asChild>
                <Link href="/clients/new">
                  <Plus aria-hidden /> Add client
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div className="relative mb-4 max-w-md">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id="client-search"
          type="search"
          aria-label="Search by name or phone"
          placeholder="Search name or phone"
          className="pl-9"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {clients.error ? <Alert>{errorText(clients.error, 'Could not load clients.')}</Alert> : null}
      {clients.isLoading ? <ListSkeleton rows={5} /> : null}
      {clients.data && clients.data.clients.length === 0 ? (
        search ? (
          <EmptyState
            icon={Search}
            title={`No clients match “${search}”`}
            hint="Check the spelling, or search by phone number."
          />
        ) : (
          <EmptyState
            icon={Users}
            title="No clients yet"
            hint="Add your first client to open a case for them."
            action={
              readOnly ? null : (
                <Button asChild size="sm">
                  <Link href="/clients/new">
                    <Plus aria-hidden /> Add client
                  </Link>
                </Button>
              )
            }
          />
        )
      ) : null}
      {clients.data?.clients.length ? (
        <ListCard aria-busy={clients.isFetching} aria-label="Clients">
          {clients.data.clients.map((c) => (
            <li key={c.id}>
              <Link
                href={`/clients/${c.id}`}
                className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-6"
              >
                <ClientAvatar name={c.name} type={c.type} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{c.name}</p>
                  <p className="truncate text-[0.8125rem] text-muted-foreground">
                    {[CLIENT_TYPE_LABEL[c.type], c.phone, c.email].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Badge tone={c.caseCount ? 'success' : 'outline'}>
                  {c.caseCount} {c.caseCount === 1 ? 'case' : 'cases'}
                </Badge>
                <ChevronRight
                  className="hidden size-4 shrink-0 text-muted-foreground sm:block"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ListCard>
      ) : null}
      <div className="mt-4">
        <Pager page={page} hasMore={!!clients.data?.hasMore} onPage={setPage} />
      </div>
    </div>
  );
}
