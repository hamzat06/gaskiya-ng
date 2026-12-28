'use client';
import { OPS_PAGE_SIZE, type OpsFirmsPage, OpsFirmStatus } from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FoundingBadge, StatusBadge } from '@/components/ops/firm-badges';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatBytes, formatDate, planText, STATUS } from '@/lib/format';

export default function FirmsPage() {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(typed.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [typed]);

  const params = new URLSearchParams({ page: String(page) });
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  const res = useQuery({
    queryKey: ['firms', q, status, page],
    queryFn: () => api<OpsFirmsPage>(`/firms?${params}`),
    placeholderData: keepPreviousData,
  });
  const data = res.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / OPS_PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader
        title="Firms"
        description={
          data ? `${data.total} firm${data.total === 1 ? '' : 's'}` : 'Every firm on Gaskiya'
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_14rem]">
        <div className="space-y-1.5">
          <Label htmlFor="firm-search">Search</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="firm-search"
              className="pl-9"
              placeholder="Name, web address or firm email"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="firm-status">Status</Label>
          <Select
            id="firm-status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {OpsFirmStatus.options.map((s) => (
              <option key={s} value={s}>
                {STATUS[s].label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {res.error ? <Alert>{errorText(res.error)}</Alert> : null}
      {!data ? (
        <ListSkeleton rows={6} />
      ) : !data.firms.length ? (
        <EmptyState icon={Building2} title="No firms match" hint="Try another search or status." />
      ) : (
        <>
          {/* Laptop: a table. Phone: one card per firm. */}
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-[0.75rem] text-muted-foreground">
                <tr>
                  {[
                    'Firm',
                    'Plan',
                    'Status',
                    'Trial ends',
                    'Seats',
                    'Storage',
                    'Created',
                    'Last activity',
                  ].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-semibold whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.firms.map((f) => (
                  <tr key={f.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/firms/${f.id}`}
                        className="font-medium text-emerald-strong hover:underline"
                      >
                        {f.name}
                      </Link>
                      <p className="flex flex-wrap items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                        {f.slug}
                        {f.founding ? <FoundingBadge /> : null}
                      </p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{planText(f.plan, f.interval)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={f.status} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {f.status === 'TRIAL' ? formatDate(f.trialEndsAt) : '—'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {f.seats.used} / {f.seats.limit ?? 'Unlimited'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {formatBytes(f.storage.usedBytes)} / {formatBytes(f.storage.limitBytes)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(f.createdAt)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {f.lastActivityAt ? formatDate(f.lastActivityAt) : 'None'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="space-y-3 md:hidden">
            {data.firms.map((f) => (
              <li key={f.id}>
                <Card className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/firms/${f.id}`}
                        className="font-medium text-emerald-strong hover:underline"
                      >
                        {f.name}
                      </Link>
                      <p className="text-[0.8125rem] text-muted-foreground">{f.slug}</p>
                    </div>
                    <StatusBadge status={f.status} />
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[0.8125rem]">
                    <dt className="text-muted-foreground">Plan</dt>
                    <dd>{planText(f.plan, f.interval)}</dd>
                    <dt className="text-muted-foreground">Seats</dt>
                    <dd>
                      {f.seats.used} / {f.seats.limit ?? 'Unlimited'}
                    </dd>
                    <dt className="text-muted-foreground">Storage</dt>
                    <dd>
                      {formatBytes(f.storage.usedBytes)} / {formatBytes(f.storage.limitBytes)}
                    </dd>
                    {f.status === 'TRIAL' ? (
                      <>
                        <dt className="text-muted-foreground">Trial ends</dt>
                        <dd>{formatDate(f.trialEndsAt)}</dd>
                      </>
                    ) : null}
                    <dt className="text-muted-foreground">Last activity</dt>
                    <dd>{f.lastActivityAt ? formatDate(f.lastActivityAt) : 'None'}</dd>
                  </dl>
                  {f.founding ? (
                    <div className="mt-2">
                      <FoundingBadge />
                    </div>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
          {pages > 1 ? (
            <div className="mt-4 flex items-center justify-between gap-3 text-sm">
              <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Newer
              </Button>
              <span className="text-muted-foreground">
                Page {page} of {pages}
              </span>
              <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Older
              </Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
