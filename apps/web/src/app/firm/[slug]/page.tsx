'use client';
import {
  addDays,
  type CaseCounts,
  type CasesResponse,
  formatBytes,
  formatDateKey,
  type HearingCounts,
  type HearingsResponse,
  lagosDateKey,
  relativeDay,
  type StorageUsage,
  type SubscriptionStatus,
} from '@gaskiya/shared';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  ArrowRight,
  Briefcase,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  type LucideIcon,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useId } from 'react';
import { errorText } from '@/components/cases/data';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { HearingRow } from '@/components/hearings/hearing-row';
import { OnboardingChecklist } from '@/components/onboarding/onboarding-checklist';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ListCard } from '@/components/ui/list';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { InstallCard } from '@/components/pwa/install-card';

const STATUS: Record<SubscriptionStatus, { label: string; tone: BadgeTone }> = {
  TRIAL: { label: 'Free trial', tone: 'info' },
  ACTIVE: { label: 'Active', tone: 'success' },
  GRACE: { label: 'Payment overdue', tone: 'warning' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'outline' },
};

function greeting(now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Africa/Lagos',
    }).format(now),
  );
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export default function DashboardPage() {
  const { firm, me } = useFirm();
  const first = me.user.fullName.split(' ')[0];
  const isAdmin = firm.membership.role === 'ADMIN';
  const readOnly = useReadOnly();
  const checklist = isAdmin && !firm.onboardingCompleted && !readOnly;
  const today = lagosDateKey();
  const tomorrow = addDays(today, 1);
  const weekEnd = addDays(today, 6);
  // Counts for the tiles and "See all (N)"; the lists load their first few. The API applies
  // case access to both, so Lawyers and Staff count and see only their own cases.
  const counts = useQuery({
    queryKey: ['hearings', 'counts'],
    queryFn: () => api<HearingCounts>('/hearings/counts'),
  });
  const todays = useQuery({
    queryKey: ['hearings', 'upcoming', 'days=1&openCases=true'],
    queryFn: () => api<HearingsResponse>('/hearings?view=upcoming&days=1&openCases=true'),
  });
  const next = useQuery({
    queryKey: ['hearings', 'upcoming', `from=${tomorrow}&to=${weekEnd}&openCases=true`],
    queryFn: () =>
      api<HearingsResponse>(
        `/hearings?view=upcoming&from=${tomorrow}&to=${weekEnd}&openCases=true`,
      ),
  });
  const missing = useQuery({
    queryKey: ['hearings', 'missing', 'dashboard'],
    queryFn: () => api<HearingsResponse>('/hearings?view=missing&openCases=true'),
  });
  const c = counts.data;
  const laterCount = c ? c.next7Days - c.today : 0;
  const nextOne = next.data?.hearings[0];
  const scope = isAdmin ? 'In the firm' : 'Yours';
  const weekHref = (from: string) => `/hearings?range=custom&from=${from}&to=${weekEnd}`;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={`${greeting()}, ${first}`}
        description={`${formatDateKey(today)} · ${firm.name}`}
        actions={
          <Button asChild variant="outline">
            <Link href="/hearings">
              <CalendarClock aria-hidden /> All hearings
            </Link>
          </Button>
        }
      />

      <OnboardingChecklist />

      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label="Today" value={c?.today ?? '–'} hint={scope} href="/hearings?range=today" />
        <Stat label="Next 7 days" value={c?.next7Days ?? '–'} hint={scope} href={weekHref(today)} />
        <Stat
          label={
            <>
              <span className="sm:hidden">Missing</span>
              <span className="hidden sm:inline">Outcome missing</span>
            </>
          }
          value={c?.missing ?? '–'}
          hint="Past hearings"
          href="/hearings?view=missing"
          alert={!!c?.missing}
        />
      </div>

      {/* Two columns by the page's own width (52rem), not the window's: beside the sidebar on
          a 1024px screen the side column would be too narrow to read. Cards that sit in the side
          column on wide pages but elsewhere in the single column are placed twice, each shown
          at one width (the data is fetched once). Phone order: tiles, Today in court, install,
          Outcome missing, Next 7 days, Needs a date, Quick actions. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-6 @[52rem]:grid-cols-3">
          <div className="space-y-6 @[52rem]:col-span-2">
            {isAdmin ? <SubscriptionCard className="@[52rem]:hidden" /> : null}

            <HearingsCard
              id="today-heading"
              title="Today in court"
              description={
                todays.data?.hearings.length
                  ? 'Record each outcome when you’re back from court.'
                  : undefined
              }
              query={todays}
              more={
                c && c.today > SHOWN ? { href: '/hearings?range=today', count: c.today } : undefined
              }
              showDate={false}
              empty={{
                icon: Sun,
                title: 'No hearings today',
                hint: nextOne
                  ? `Next: ${relativeDay(nextOne.date)}.`
                  : 'Nothing in the next 7 days either.',
              }}
            />

            {/* Install: on phones straight after Today in court; wider, in the side column. */}
            <InstallCard slim className="@[52rem]:hidden" />

            {c?.missing ? (
              <HearingsCard
                id="missing-heading"
                title="Outcome missing"
                description="These hearings have passed with nothing recorded."
                query={missing}
                more={
                  c.missing > SHOWN
                    ? { href: '/hearings?view=missing', count: c.missing }
                    : undefined
                }
                tone="danger"
              />
            ) : null}

            <HearingsCard
              id="week-heading"
              title="Next 7 days"
              query={next}
              more={
                laterCount > SHOWN ? { href: weekHref(tomorrow), count: laterCount } : undefined
              }
              empty={{
                icon: CalendarCheck2,
                title: 'Nothing else in the next 7 days',
                hint: readOnly ? '' : 'Add hearings from a case page.',
              }}
            />

            <NeedsDate className="@[52rem]:hidden" />
          </div>

          <div className="space-y-6">
            {isAdmin ? <SubscriptionCard className="hidden @[52rem]:block" /> : null}

            {/* The setup checklist covers the same actions while it shows. */}
            {checklist || readOnly ? null : (
              <Card>
                <CardHeader title="Quick actions" />
                <ul className="divide-y divide-border">
                  <QuickAction
                    href="/cases/new"
                    icon={Briefcase}
                    title="Add a case"
                    hint="Open a new matter"
                  />
                  <QuickAction
                    href="/clients/new"
                    icon={Users}
                    title="Add a client"
                    hint="A person or a company"
                  />
                  {isAdmin ? (
                    <QuickAction
                      href="/settings/members"
                      icon={UserPlus}
                      title="Invite a colleague"
                      hint="Lawyers and staff"
                    />
                  ) : (
                    <QuickAction
                      href="/cases"
                      icon={Briefcase}
                      title="Your cases"
                      hint="Soonest hearing first"
                    />
                  )}
                </ul>
              </Card>
            )}

            <NeedsDate className="hidden @[52rem]:block" />

            <InstallCard slim className="hidden @[52rem]:block" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Each dashboard list shows at most this many, then "See all (N)". */
const SHOWN = 5;

/**
 * Admins only, and only when something needs doing (30 Dec 2026): the trial ends within 7 days,
 * a payment failed (grace), the firm is read-only, or storage is over 80% full. Otherwise hidden.
 */
function SubscriptionCard({ className }: { className?: string }) {
  const { firm } = useFirm();
  const id = useId();
  const storage = useQuery({
    queryKey: ['storage'],
    queryFn: () => api<StorageUsage>('/storage'),
  });
  const items: { title: string; text: string; href: string; action: string }[] = [];
  if (firm.subscriptionStatus === 'EXPIRED')
    items.push({
      title: 'Read-only',
      text: 'The subscription has ended: everyone can still see everything, but nothing can be added or changed.',
      href: '/settings/billing',
      action: 'Choose a plan',
    });
  if (firm.subscriptionStatus === 'GRACE')
    items.push({
      title: 'Payment failed',
      text: firm.graceUntil
        ? `Update your card by ${formatDate(firm.graceUntil)} to keep everything working.`
        : 'Update your card to keep everything working.',
      href: '/settings/billing',
      action: 'Update payment',
    });
  if (
    firm.subscriptionStatus === 'TRIAL' &&
    new Date(firm.trialEndsAt).getTime() - Date.now() <= 7 * 86_400_000
  )
    items.push({
      title: `Trial ends ${formatDate(firm.trialEndsAt)}`,
      text: 'Choose a plan to keep going. The days left on your trial are kept.',
      href: '/settings/billing',
      action: 'Choose a plan',
    });
  const s = storage.data;
  if (s?.limitBytes && s.usedBytes / s.limitBytes > 0.8)
    items.push({
      title: `Storage ${Math.min(100, Math.round((s.usedBytes / s.limitBytes) * 100))}% full`,
      text: `${formatBytes(s.usedBytes)} of ${formatBytes(s.limitBytes)} used, Trash included.`,
      href: '/settings/storage',
      action: 'See what uses storage',
    });
  if (!items.length) return null;
  const status = STATUS[firm.subscriptionStatus];
  return (
    <section aria-labelledby={id} className={className}>
      <Card className="border-[#f1b8b2]">
        <CardHeader
          id={id}
          title="Subscription"
          action={<Badge tone={status.tone}>{status.label}</Badge>}
        />
        <CardContent className="space-y-4 text-sm">
          {items.map((i) => (
            <div key={i.title}>
              <p className="font-semibold">{i.title}</p>
              <p className="mt-0.5 text-muted-foreground">{i.text}</p>
              <Button asChild size="sm" className="mt-2">
                <Link href={i.href}>{i.action}</Link>
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}

function Stat({
  label,
  value,
  hint,
  href,
  alert,
}: {
  label: React.ReactNode;
  value: number | string;
  hint: string;
  href: string;
  alert?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'rounded-xl border bg-card p-3 shadow-card transition hover:border-border-strong hover:shadow-lift focus-visible:ring-2 focus-visible:ring-emerald-strong focus-visible:outline-none sm:p-4',
        alert ? 'border-[#f1b8b2]' : 'border-border',
      )}
    >
      <span className="block text-xs font-medium text-muted-foreground sm:text-[0.8125rem]">
        {label}
      </span>
      <span
        className={cn(
          'mt-1 block font-display text-2xl font-semibold sm:text-3xl',
          alert ? 'text-danger-fg' : 'text-evergreen',
        )}
      >
        {value}
      </span>
      <span className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{hint}</span>
    </Link>
  );
}

function HearingsCard({
  id,
  title,
  description,
  query,
  showDate = true,
  more,
  empty,
  tone,
}: {
  id: string;
  title: string;
  description?: string;
  query: UseQueryResult<HearingsResponse>;
  showDate?: boolean;
  more?: { href: string; count: number };
  empty?: { icon: LucideIcon; title: string; hint: string };
  tone?: 'danger';
}) {
  const items = query.data?.hearings.slice(0, SHOWN) ?? [];
  return (
    <section aria-labelledby={id}>
      <Card className={cn('overflow-hidden', tone === 'danger' && 'border-[#f1b8b2]')}>
        <CardHeader
          id={id}
          title={title}
          description={description}
          action={more ? <SeeAll href={more.href} count={more.count} /> : null}
        />
        {query.error ? (
          <CardContent>
            <Alert>{errorText(query.error, 'Could not load hearings.')}</Alert>
          </CardContent>
        ) : null}
        {query.isLoading ? (
          <CardContent>
            <ListSkeleton rows={2} />
          </CardContent>
        ) : null}
        {query.data && !items.length && empty ? (
          <div className="flex items-center gap-3 px-5 py-5 sm:px-6">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-success-bg text-emerald-strong">
              <empty.icon className="size-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold">{empty.title}</p>
              <p className="text-[0.8125rem] text-muted-foreground">{empty.hint}</p>
            </div>
          </div>
        ) : null}
        {items.length ? (
          <ListCard className="rounded-none border-0 shadow-none">
            {items.map((h) => (
              <HearingRow key={h.id} h={h} showDate={showDate} />
            ))}
          </ListCard>
        ) : null}
      </Card>
    </section>
  );
}

function QuickAction({
  href,
  icon: Icon,
  title,
  hint,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  hint: string;
}) {
  return (
    <li>
      <Link
        href={href}
        className="group flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-6"
      >
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-evergreen text-champagne">
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block text-[0.8125rem] text-muted-foreground">{hint}</span>
        </span>
        <ArrowRight
          className="size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-emerald-strong"
          aria-hidden
        />
      </Link>
    </li>
  );
}

/** "See all (N)": N is the whole list's count, not just the rows shown. */
function SeeAll({ href, count }: { href: string; count: number }) {
  return (
    <Button asChild variant="link" size="sm">
      <Link href={href}>
        See all ({count}) <ArrowRight aria-hidden />
      </Link>
    </Button>
  );
}

/**
 * Open cases with no hearing from today on, longest waiting first (decided 29 Dec 2026), in
 * compact rows for the side column. Lawyers and Staff see only their cases: the API applies case
 * access to the list and the count.
 */
function NeedsDate({ className }: { className?: string }) {
  const id = useId();
  const q = useQuery({
    queryKey: ['cases', 'list', 'sort=needs-date'],
    queryFn: () => api<CasesResponse>('/cases?sort=needs-date'),
  });
  const counts = useQuery({
    queryKey: ['cases', 'counts'],
    queryFn: () => api<CaseCounts>('/cases/counts'),
  });
  const cases = q.data?.cases.slice(0, SHOWN) ?? [];
  const total = counts.data?.needsDate ?? 0;
  return (
    <section aria-labelledby={id} className={className}>
      <Card className="overflow-hidden">
        <CardHeader
          id={id}
          title="Needs a date"
          description={cases.length ? 'Open cases with no hearing fixed.' : undefined}
          action={total > SHOWN ? <SeeAll href="/cases?sort=needs-date" count={total} /> : null}
        />
        {q.error ? (
          <CardContent>
            <Alert>{errorText(q.error, 'Could not load cases.')}</Alert>
          </CardContent>
        ) : null}
        {q.isLoading ? (
          <CardContent>
            <ListSkeleton rows={2} />
          </CardContent>
        ) : null}
        {q.data && !cases.length ? (
          <div className="flex items-center gap-3 px-5 py-5 sm:px-6">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-success-bg text-emerald-strong">
              <CalendarPlus className="size-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold">Every open case has a date</p>
              <p className="text-[0.8125rem] text-muted-foreground">
                Cases with no hearing fixed show up here.
              </p>
            </div>
          </div>
        ) : null}
        {cases.length ? (
          <ul aria-label="Cases that need a date" className="divide-y divide-border">
            {cases.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/cases/${c.id}`}
                  className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-6"
                >
                  <span
                    aria-hidden
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-dashed border-border-strong text-muted-foreground"
                  >
                    <CalendarDays className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{c.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {c.lastHearingAt
                        ? `Last hearing ${formatDate(c.lastHearingAt)}`
                        : 'No hearings yet'}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </section>
  );
}
