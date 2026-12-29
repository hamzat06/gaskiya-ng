'use client';
import {
  ANALYTICS_PRESET_LABEL,
  type AnalyticsAccess,
  AnalyticsPreset,
  AnalyticsQuery,
  type CasesAnalytics,
  type HearingsAnalytics,
  lagosDateKey,
  type MoneyAnalytics,
  type Period,
  planHas,
  presetRange,
  previousRange,
  type WorkloadAnalytics,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Suspense, useState } from 'react';
import { LockedPreview } from '@/components/analytics/locked-preview';
import {
  CasesSection,
  HearingsSection,
  MoneySection,
  rangeText,
  WorkloadSection,
} from '@/components/analytics/sections';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { downloadFile } from '@/lib/download';
import { useQueryState } from '@/lib/use-query-state';

type Section = AnalyticsAccess['sections'][number];
const SECTION_LABEL: Record<Section, string> = {
  CASES: 'Cases',
  HEARINGS: 'Hearings',
  WORKLOAD: 'Workload',
  MONEY: 'Money',
};
const DEFAULT_PRESET = 'LAST_6_MONTHS' as const;

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Analytics />
    </Suspense>
  );
}

/** The chosen period, from the address: a preset, or custom dates that pass the API's rules. */
function usePeriod(today: string) {
  const { get, set } = useQueryState();
  const preset = AnalyticsPreset.catch(DEFAULT_PRESET).parse(get('period') || DEFAULT_PRESET);
  const custom =
    preset === 'CUSTOM' &&
    AnalyticsQuery.safeParse({ from: get('from'), to: get('to') }).success &&
    get('to') <= today;
  const period: Period =
    preset !== 'CUSTOM'
      ? presetRange(preset, today)
      : custom
        ? { from: get('from'), to: get('to') }
        : presetRange(DEFAULT_PRESET, today);
  return { preset: preset === 'CUSTOM' && !custom ? DEFAULT_PRESET : preset, period, set };
}

function Analytics() {
  const { firm } = useFirm();
  const today = lagosDateKey();
  const isAdmin = firm.membership.role === 'ADMIN';
  const onPlan = planHas(firm.plan, 'ANALYTICS');
  // Lawyers and Staff without Billing access have no Analytics; the API refuses them too.
  const mayUse = isAdmin || firm.invoiceAccess === 'BILLING';

  if (!mayUse) {
    return (
      <div className="mx-auto max-w-6xl">
        <PageHeader title="Analytics" />
        <Alert tone="info">
          Analytics is for Admins, and for Staff with Billing access (the Money section only).
        </Alert>
      </div>
    );
  }
  if (!onPlan) {
    return (
      <div className="mx-auto max-w-6xl">
        <PageHeader
          title="Analytics"
          description="How your firm is doing: cases, hearings, workload and money."
        />
        <LockedPreview today={today} isAdmin={isAdmin} />
      </div>
    );
  }
  return <Dashboard today={today} firmName={firm.name} />;
}

function Dashboard({ today, firmName }: { today: string; firmName: string }) {
  const { preset, period, set } = usePeriod(today);
  const previous = previousRange(period);
  const qs = `from=${period.from}&to=${period.to}`;

  const access = useQuery({
    queryKey: ['analytics', 'access'],
    queryFn: () => api<AnalyticsAccess>('/analytics/access'),
    staleTime: 60_000,
  });
  const sections = access.data?.sections ?? [];
  const has = (s: Section) => sections.includes(s);
  const cases = useQuery({
    queryKey: ['analytics', 'cases', qs],
    queryFn: () => api<CasesAnalytics>(`/analytics/cases?${qs}`),
    enabled: has('CASES'),
  });
  const hearings = useQuery({
    queryKey: ['analytics', 'hearings', qs],
    queryFn: () => api<HearingsAnalytics>(`/analytics/hearings?${qs}`),
    enabled: has('HEARINGS'),
  });
  const workload = useQuery({
    queryKey: ['analytics', 'workload'],
    queryFn: () => api<WorkloadAnalytics>('/analytics/workload'),
    enabled: has('WORKLOAD'),
  });
  const money = useQuery({
    queryKey: ['analytics', 'money', qs],
    queryFn: () => api<MoneyAnalytics>(`/analytics/money?${qs}`),
    enabled: has('MONEY'),
  });

  const [picking, setPicking] = useState(preset === 'CUSTOM');
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    setDownloading(true);
    try {
      await downloadFile(
        `/analytics/export?${qs}`,
        `gaskiya-analytics-${period.from}-to-${period.to}.xlsx`,
      );
    } catch (e) {
      toast.error(errorText(e, 'Could not make the Excel file. Try again.'));
    } finally {
      setDownloading(false);
    }
  };

  const moneyOnly = sections.length === 1 && has('MONEY');
  const failed = [access, cases, hearings, workload, money].find((q) => q.error)?.error;

  return (
    <div className="mx-auto max-w-6xl pb-12">
      <PageHeader
        title="Analytics"
        description={
          moneyOnly
            ? `Money in ${firmName}. You see this because you have Billing access.`
            : `How ${firmName} is doing: cases, hearings, workload and money.`
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <Label htmlFor="period">Period</Label>
          <Select
            id="period"
            className="mt-1.5 sm:w-60"
            value={picking ? 'CUSTOM' : preset}
            onChange={(e) => {
              const v = e.target.value as AnalyticsPreset;
              if (v === 'CUSTOM') return setPicking(true);
              setPicking(false);
              set({ period: v === DEFAULT_PRESET ? null : v, from: null, to: null });
            }}
          >
            {AnalyticsPreset.options.map((p) => (
              <option key={p} value={p}>
                {ANALYTICS_PRESET_LABEL[p]}
              </option>
            ))}
          </Select>
          <p className="mt-2 text-[0.8125rem] text-muted-foreground">
            {rangeText(period)}, compared with {rangeText(previous)}
          </p>
        </div>
        <Button variant="outline" onClick={download} disabled={downloading || !sections.length}>
          <Download aria-hidden /> {downloading ? 'Making the file…' : 'Download Excel'}
        </Button>
      </div>
      {picking ? (
        <CustomDates
          today={today}
          period={period}
          onApply={(from, to) => set({ period: 'CUSTOM', from, to })}
        />
      ) : null}

      {sections.length > 1 ? (
        <nav
          aria-label="Sections"
          className="sticky top-0 z-20 -mx-4 mt-6 flex gap-1 overflow-x-auto border-b border-border bg-ivory px-4 sm:mx-0 sm:px-0"
        >
          {sections.map((s) => (
            <a
              key={s}
              href={`#${s.toLowerCase()}`}
              className="-mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground hover:border-emerald-strong hover:text-emerald-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {SECTION_LABEL[s]}
            </a>
          ))}
        </nav>
      ) : null}

      {failed ? (
        <Alert className="mt-6">
          {errorText(failed, 'Could not load the figures. Try again.')}
        </Alert>
      ) : null}
      {access.isLoading ? <Loading /> : null}
      {has('CASES') ? cases.data ? <CasesSection data={cases.data} /> : <Loading /> : null}
      {has('HEARINGS') ? (
        hearings.data ? (
          <HearingsSection data={hearings.data} today={today} />
        ) : (
          <Loading />
        )
      ) : null}
      {has('WORKLOAD') ? (
        workload.data ? (
          <WorkloadSection data={workload.data} />
        ) : (
          <Loading />
        )
      ) : null}
      {has('MONEY') ? money.data ? <MoneySection data={money.data} /> : <Loading /> : null}
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-3 pt-8" aria-busy>
      <Skeleton className="h-7 w-40" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

/** Two dates, checked as the API checks them: in order, up to today, at most a year apart. */
function CustomDates({
  today,
  period,
  onApply,
}: {
  today: string;
  period: Period;
  onApply: (from: string, to: string) => void;
}) {
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [error, setError] = useState('');
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    if (to > today) return setError('Pick an end date up to today.');
    const r = AnalyticsQuery.safeParse({ from, to });
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'Check the dates.');
    setError('');
    onApply(from, to);
  };
  return (
    <form
      onSubmit={apply}
      className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3"
    >
      <div>
        <Label htmlFor="from">From</Label>
        <Input
          id="from"
          type="date"
          className="mt-1.5"
          max={today}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          aria-describedby={error ? 'dates-error' : undefined}
        />
      </div>
      <div>
        <Label htmlFor="to">To</Label>
        <Input
          id="to"
          type="date"
          className="mt-1.5"
          max={today}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          aria-describedby={error ? 'dates-error' : undefined}
        />
      </div>
      <Button type="submit">Show these dates</Button>
      {error ? (
        <p id="dates-error" role="alert" className="basis-full text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p className="basis-full text-xs text-muted-foreground">Up to a year at a time.</p>
      )}
    </form>
  );
}
