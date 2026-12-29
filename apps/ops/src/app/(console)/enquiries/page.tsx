'use client';
import {
  OPS_ENQUIRY_SORT_DIR,
  OpsEnquirySort,
  type OpsEnquiriesPage,
  type OpsEnquiry,
} from '@gaskiya/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import { Suspense } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, type SortDir } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { Select } from '@/components/ui/select';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useListParams } from '@/lib/use-list-params';

const STATUSES = ['open', 'handled', 'all'] as const;
type Status = (typeof STATUSES)[number];

export default function EnquiriesPage() {
  return (
    <Suspense>
      <Enquiries />
    </Suspense>
  );
}

function Enquiries() {
  const { get, set, page, pageSize, query } = useListParams();
  const status: Status = (STATUSES as readonly string[]).includes(get('status'))
    ? (get('status') as Status)
    : 'open';
  const sortKey = OpsEnquirySort.safeParse(get('sort')).data ?? 'received';
  const dir = (get('dir') || OPS_ENQUIRY_SORT_DIR[sortKey]) as SortDir;
  const qs = query({ status, sort: get('sort'), dir: get('dir') });
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['enquiries', qs],
    queryFn: () => api<OpsEnquiriesPage>(`/enquiries?${qs}`),
    placeholderData: keepPreviousData,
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
  const markButton = (e: OpsEnquiry) => (
    <Button
      variant="outline"
      size="sm"
      disabled={mark.isPending}
      onClick={() => mark.mutate({ id: e.id, handled: !e.handledAt })}
    >
      {e.handledAt ? 'Mark open again' : 'Mark handled'}
      <span className="sr-only">: {e.firmName}</span>
    </Button>
  );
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
              onChange={(e) => set({ status: e.target.value === 'open' ? null : e.target.value })}
            >
              <option value="open">Open</option>
              <option value="handled">Handled</option>
              <option value="all">All</option>
            </Select>
          </div>
        }
      />
      {q.error ? <Alert>{errorText(q.error)}</Alert> : null}
      <DataTable
        caption="Enterprise enquiries"
        columns={[
          {
            key: 'firm',
            header: 'Firm',
            sortable: true,
            cell: (e) => (
              <div className="md:min-w-[10rem]">
                <p className="font-semibold">{e.firmName}</p>
                <p className="text-[0.8125rem] text-muted-foreground">
                  {e.firmSize} people{e.fromFirmSlug ? ` · from inside ${e.fromFirmSlug}` : ''}
                </p>
              </div>
            ),
          },
          {
            key: 'contact',
            header: 'Contact',
            cell: (e) => (
              <div className="md:min-w-[17rem]">
                <p>{e.name}</p>
                <a
                  href={`mailto:${e.email}`}
                  className="font-medium [overflow-wrap:anywhere] text-emerald-strong hover:underline md:[overflow-wrap:normal]"
                >
                  {e.email}
                </a>
                {e.phone ? <p className="text-[0.8125rem]">{e.phone}</p> : null}
              </div>
            ),
          },
          {
            key: 'message',
            header: 'Message',
            cell: (e) =>
              e.message ? (
                <p className="max-w-md md:min-w-[14rem] whitespace-pre-wrap">{e.message}</p>
              ) : (
                <span className="text-muted-foreground">–</span>
              ),
          },
          {
            key: 'received',
            header: 'Received',
            sortable: true,
            firstDir: 'desc',
            dirLabels: { asc: 'oldest first', desc: 'newest first' },
            cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.createdAt)}</span>,
          },
          {
            key: 'status',
            header: 'Status',
            hideOnPhone: true,
            cell: (e) => (
              <div className="md:min-w-[9rem]">
                {e.handledAt ? (
                  <Badge tone="success">Handled</Badge>
                ) : (
                  <Badge tone="warning">Open</Badge>
                )}
                {e.handledAt ? (
                  <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                    by {e.handledByName}, {formatDateTime(e.handledAt)}
                  </p>
                ) : null}
                <div className="mt-2 hidden md:block">{markButton(e)}</div>
              </div>
            ),
          },
        ]}
        rows={q.data?.enquiries}
        rowKey={(e) => e.id}
        sort={{ key: sortKey, dir }}
        onSort={(s) =>
          set({
            sort: s.key === 'received' ? null : s.key,
            dir: s.dir === OPS_ENQUIRY_SORT_DIR[s.key as OpsEnquirySort] ? null : s.dir,
          })
        }
        phoneAside={(e) =>
          e.handledAt ? <Badge tone="success">Handled</Badge> : <Badge tone="warning">Open</Badge>
        }
        phoneFooter={(e) => markButton(e)}
        empty={
          <EmptyState
            icon={Inbox}
            title={status === 'open' ? 'No open enquiries' : 'No enquiries'}
          />
        }
      />
      <Pagination
        page={page}
        pageSize={pageSize}
        total={q.data?.total}
        noun={['enquiry', 'enquiries']}
        onPage={(n) => set({ page: n })}
        onPageSize={(n) => set({ size: n })}
      />
    </>
  );
}
