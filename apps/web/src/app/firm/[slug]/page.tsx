'use client';
import {
  type CasesResponse,
  formatDateKey,
  type HearingListItem,
  type HearingsResponse,
  lagosDateKey,
  PLAN_LABEL,
  relativeDay,
  type SubscriptionStatus,
} from '@gaskiya/shared';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  ArrowRight,
  Briefcase,
  CalendarCheck2,
  CalendarClock,
  CalendarPlus,
  FolderOpen,
  type LucideIcon,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { CaseRow } from '@/components/cases/case-row';
import { errorText } from '@/components/cases/data';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { HearingRow } from '@/components/hearings/hearing-row';
import { OnboardingChecklist } from '@/components/onboarding/onboarding-checklist';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, Eyebrow } from '@/components/ui/card';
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
  const week = useQuery({
    queryKey: ['hearings', 'upcoming', 'days=7&openCases=true'],
    queryFn: () => api<HearingsResponse>('/hearings?view=upcoming&days=7&openCases=true'),
  });
  const missing = useQuery({
    queryKey: ['hearings', 'missing', 'dashboard'],
    queryFn: () => api<HearingsResponse>('/hearings?view=missing&openCases=true'),
  });
  const today = lagosDateKey();
  const todays = week.data?.hearings.filter((h) => h.date === today) ?? [];
  const later = week.data?.hearings.filter((h) => h.date !== today) ?? [];
  const missingCount = missing.data
    ? `${missing.data.hearings.length}${missing.data.hasMore ? '+' : ''}`
    : '–';
  const status = STATUS[firm.subscriptionStatus];
  const scope = isAdmin ? 'In the firm' : 'On your cases';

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
        <Stat label="Today" value={week.data ? todays.length : '–'} hint={scope} href="/hearings" />
        <Stat
          label="Next 7 days"
          value={week.data ? week.data.hearings.length : '–'}
          hint={scope}
          href="/hearings"
        />
        <Stat
          label={
            <>
              <span className="sm:hidden">Missing</span>
              <span className="hidden sm:inline">Outcome missing</span>
            </>
          }
          value={missingCount}
          hint="Past hearings"
          href="/hearings?view=missing"
          alert={!!missing.data?.hearings.length}
        />
      </div>

      {/* Two columns by the page's own width (52rem), not the window's: beside the sidebar on
          a 1024px screen the side column would be too narrow to read. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-6 @[52rem]:grid-cols-3">
          <div className="space-y-6 @[52rem]:col-span-2">
            <HearingsCard
              id="today-heading"
              title="Today in court"
              description={
                todays.length ? 'Record each outcome when you’re back from court.' : undefined
              }
              query={week}
              items={todays}
              showDate={false}
              empty={{
                icon: Sun,
                title: 'No hearings today',
                hint: later.length
                  ? `Next: ${relativeDay(later[0]!.date)}.`
                  : 'Nothing in the next 7 days either.',
              }}
            />

            {/* Install: on phones straight after Today in court; wider, in the side column. */}
            <InstallCard slim className="@[52rem]:hidden" />

            {missing.data?.hearings.length ? (
              <HearingsCard
                id="missing-heading"
                title="Outcome missing"
                description="These hearings have passed with nothing recorded."
                query={missing}
                items={missing.data.hearings.slice(0, 5)}
                more={
                  missing.data.hearings.length > 5 || missing.data.hasMore
                    ? '/hearings?view=missing'
                    : undefined
                }
                tone="danger"
              />
            ) : null}

            <HearingsCard
              id="week-heading"
              title="Later this week"
              query={week}
              items={later.slice(0, 8)}
              more={later.length > 8 ? '/hearings' : undefined}
              empty={{
                icon: CalendarCheck2,
                title: 'Nothing else this week',
                hint: readOnly ? '' : 'Add hearings from a case page.',
              }}
            />

            <NeedsDate />

            <RecentCases />
          </div>

          <div className="space-y-6">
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
                      icon={FolderOpen}
                      title="Your cases"
                      hint="Soonest hearing first"
                    />
                  )}
                </ul>
              </Card>
            )}

            <InstallCard slim className="hidden @[52rem]:block" />

            <Card>
              <CardHeader
                title="Subscription"
                action={<Badge tone={status.tone}>{status.label}</Badge>}
              />
              <CardContent className="space-y-3 text-sm">
                <div>
                  <Eyebrow>Plan</Eyebrow>
                  <p className="mt-1 font-medium">
                    {firm.plan ? PLAN_LABEL[firm.plan] : 'Not chosen yet'}
                  </p>
                </div>
                {firm.subscriptionStatus === 'TRIAL' ? (
                  <div>
                    <Eyebrow>Trial ends</Eyebrow>
                    <p className="mt-1 font-medium">{formatDate(firm.trialEndsAt)}</p>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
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
  items,
  showDate = true,
  more,
  empty,
  tone,
}: {
  id: string;
  title: string;
  description?: string;
  query: UseQueryResult<HearingsResponse>;
  items: HearingListItem[];
  showDate?: boolean;
  more?: string;
  empty?: { icon: LucideIcon; title: string; hint: string };
  tone?: 'danger';
}) {
  return (
    <section aria-labelledby={id}>
      <Card className={cn('overflow-hidden', tone === 'danger' && 'border-[#f1b8b2]')}>
        <CardHeader
          id={id}
          title={title}
          description={description}
          action={
            more ? (
              <Button asChild variant="link" size="sm">
                <Link href={more}>
                  See all <ArrowRight aria-hidden />
                </Link>
              </Button>
            ) : null
          }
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

/** The five cases touched most recently: a new note, hearing, outcome or document bumps a case. */
function RecentCases() {
  const q = useQuery({
    queryKey: ['cases', 'list', 'sort=recent'],
    queryFn: () => api<CasesResponse>('/cases?sort=recent'),
  });
  const cases = q.data?.cases.slice(0, 5) ?? [];
  return (
    <section aria-labelledby="recent-heading">
      <Card className="overflow-hidden">
        <CardHeader
          id="recent-heading"
          title="Recently updated cases"
          action={
            cases.length ? (
              <Button asChild variant="link" size="sm">
                <Link href="/cases?sort=recent">
                  See all <ArrowRight aria-hidden />
                </Link>
              </Button>
            ) : null
          }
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
              <Briefcase className="size-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold">No cases yet</p>
              <p className="text-[0.8125rem] text-muted-foreground">
                Cases you can see show up here.
              </p>
            </div>
          </div>
        ) : null}
        {cases.length ? (
          <ListCard
            aria-label="Recently updated cases"
            className="rounded-none border-0 shadow-none"
          >
            {cases.map((c) => (
              <CaseRow key={c.id} c={c} />
            ))}
          </ListCard>
        ) : null}
      </Card>
    </section>
  );
}

/**
 * Open cases with no hearing from today on, longest waiting first (decided 29 Dec 2026). Lawyers
 * and Staff see only their cases: the API applies case access.
 */
function NeedsDate() {
  const q = useQuery({
    queryKey: ['cases', 'list', 'sort=needs-date'],
    queryFn: () => api<CasesResponse>('/cases?sort=needs-date'),
  });
  const cases = q.data?.cases.slice(0, 5) ?? [];
  const more = (q.data?.cases.length ?? 0) > 5 || q.data?.hasMore;
  return (
    <section aria-labelledby="needs-date-heading">
      <Card className="overflow-hidden">
        <CardHeader
          id="needs-date-heading"
          title="Needs a date"
          description={
            cases.length ? 'Open cases with no hearing fixed. Longest waiting first.' : undefined
          }
          action={
            more ? (
              <Button asChild variant="link" size="sm">
                <Link href="/cases?sort=needs-date">
                  See all <ArrowRight aria-hidden />
                </Link>
              </Button>
            ) : null
          }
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
          <ListCard
            aria-label="Cases that need a date"
            className="rounded-none border-0 shadow-none"
          >
            {cases.map((c) => (
              <CaseRow
                key={c.id}
                c={c}
                detail={
                  c.lastHearingAt
                    ? `No date fixed · last hearing ${formatDate(c.lastHearingAt)}`
                    : 'No date fixed · no hearings yet'
                }
              />
            ))}
          </ListCard>
        ) : null}
      </Card>
    </section>
  );
}
