'use client';
import { type CasesResponse, PLAN_LABEL, type SubscriptionStatus } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Briefcase,
  CalendarClock,
  type LucideIcon,
  UserPlus,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { CaseRow } from '@/components/cases/case-row';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, Eyebrow } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ListCard } from '@/components/ui/list';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';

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
  const upcoming = useQuery({
    queryKey: ['cases', 'list', 'sort=next-hearing'],
    queryFn: () => api<CasesResponse>('/cases?sort=next-hearing'),
  });
  const status = STATUS[firm.subscriptionStatus];
  const cases = upcoming.data?.cases.slice(0, 5) ?? [];

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={`${greeting()}, ${first}`} description={firm.name} />

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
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
            icon={CalendarClock}
            title="Your cases"
            hint="Soonest hearing first"
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section aria-labelledby="upcoming-heading" className="lg:col-span-2">
          <Card className="overflow-hidden">
            <CardHeader
              id="upcoming-heading"
              title={isAdmin ? 'Cases by next hearing' : 'Your cases by next hearing'}
              action={
                <Button asChild variant="link" size="sm">
                  <Link href="/cases">
                    All cases <ArrowRight aria-hidden />
                  </Link>
                </Button>
              }
            />
            {upcoming.error ? (
              <CardContent>
                <Alert>{errorText(upcoming.error, 'Could not load cases.')}</Alert>
              </CardContent>
            ) : null}
            {upcoming.isLoading ? (
              <CardContent>
                <ListSkeleton rows={3} />
              </CardContent>
            ) : null}
            {upcoming.data && cases.length === 0 ? (
              <CardContent>
                <EmptyState
                  icon={Briefcase}
                  className="border-0 bg-transparent py-8"
                  title="No cases yet"
                  hint={
                    isAdmin
                      ? 'Add your first case to see it here.'
                      : 'Cases you are assigned to show up here.'
                  }
                />
              </CardContent>
            ) : null}
            {cases.length ? (
              <ListCard className="rounded-none border-0 shadow-none">
                {cases.map((c) => (
                  <CaseRow key={c.id} c={c} />
                ))}
              </ListCard>
            ) : null}
          </Card>
        </section>

        <Card className="self-start">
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
            <p className="text-[0.8125rem] text-muted-foreground">
              Hearings, reminders and documents arrive in the next steps of the build.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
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
    <Link
      href={href}
      className="group flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-card transition hover:-translate-y-px hover:border-border-strong hover:shadow-lift focus-visible:ring-2 focus-visible:ring-emerald-strong focus-visible:outline-none"
    >
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-evergreen text-champagne">
        <Icon className="size-5" aria-hidden />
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
  );
}
