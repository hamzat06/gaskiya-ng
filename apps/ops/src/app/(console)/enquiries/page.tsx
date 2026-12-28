'use client';
import type { OpsEnquiry } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

export default function EnquiriesPage() {
  const [status, setStatus] = useState<'open' | 'handled' | 'all'>('open');
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['enquiries', status],
    queryFn: () => api<OpsEnquiry[]>(`/enquiries?status=${status}`),
  });
  const mark = useMutation({
    mutationFn: ({ id, handled }: { id: string; handled: boolean }) =>
      api(`/enquiries/${id}/handled`, { method: 'PUT', body: { handled } }),
    onSuccess: (_, v) => {
      void qc.invalidateQueries({ queryKey: ['enquiries'] });
      toast.success(v.handled ? 'Marked handled' : 'Marked open again');
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <>
      <PageHeader
        title="Enterprise enquiries"
        description="From “Talk to us” on the pricing page and in Settings → Billing."
        actions={
          <div className="flex items-center gap-2">
            <Label htmlFor="enq-status" className="sr-only">
              Show
            </Label>
            <Select
              id="enq-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
            >
              <option value="open">Open</option>
              <option value="handled">Handled</option>
              <option value="all">All</option>
            </Select>
          </div>
        }
      />
      {q.error ? <Alert>{errorText(q.error)}</Alert> : null}
      {!q.data ? (
        <ListSkeleton rows={4} />
      ) : !q.data.length ? (
        <EmptyState icon={Inbox} title={status === 'open' ? 'No open enquiries' : 'No enquiries'} />
      ) : (
        <ul className="space-y-3">
          {q.data.map((e) => (
            <li key={e.id}>
              <Card className="px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {e.firmName}{' '}
                      <span className="font-normal text-muted-foreground">
                        · {e.firmSize} people
                      </span>
                    </p>
                    <p className="text-sm">
                      {e.name} ·{' '}
                      <a
                        href={`mailto:${e.email}`}
                        className="font-medium text-emerald-strong hover:underline"
                      >
                        {e.email}
                      </a>
                      {e.phone ? ` · ${e.phone}` : ''}
                    </p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      {formatDateTime(e.createdAt)}
                      {e.fromFirmSlug ? ` · from inside ${e.fromFirmSlug}` : ''}
                    </p>
                  </div>
                  {e.handledAt ? (
                    <Badge tone="success">Handled</Badge>
                  ) : (
                    <Badge tone="warning">Open</Badge>
                  )}
                </div>
                {e.message ? <p className="mt-3 text-sm whitespace-pre-wrap">{e.message}</p> : null}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[0.8125rem] text-muted-foreground">
                    {e.handledAt
                      ? `Handled by ${e.handledByName} on ${formatDateTime(e.handledAt)}`
                      : ''}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ id: e.id, handled: !e.handledAt })}
                  >
                    {e.handledAt ? 'Mark open again' : 'Mark handled'}
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
