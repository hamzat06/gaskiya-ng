'use client';
import type { OnboardingResponse, OnboardingStepKey } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { useFirm } from '@/components/firm/firm-context';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const STEPS: Record<
  OnboardingStepKey,
  { title: string; hint: string; href: string; action: string }
> = {
  CLIENT: {
    title: 'Add a client',
    hint: 'A person or a company you act for.',
    href: '/clients/new',
    action: 'Add client',
  },
  CASE: {
    title: 'Add a case',
    hint: 'Suit number, court, parties and who is on it.',
    href: '/cases/new',
    action: 'Add case',
  },
  HEARING: {
    title: 'Add a hearing',
    hint: 'From a case page. Everyone assigned gets a reminder.',
    href: '/cases',
    action: 'Open cases',
  },
  INVITE: {
    title: 'Invite a colleague',
    hint: 'Lawyers and Staff see only the cases they’re on.',
    href: '/settings/members',
    action: 'Invite',
  },
  NOTIFICATIONS: {
    title: 'Check your reminder settings',
    hint: 'How Gaskiya tells you about hearings.',
    href: '/settings/notifications',
    action: 'Check',
  },
};

/** SPEC "Onboarding": a checklist on the dashboard until done or dismissed (Admins only). */
export function OnboardingChecklist() {
  const { firm } = useFirm();
  const qc = useQueryClient();
  // Hidden while read-only: every step on it adds something.
  const show =
    firm.membership.role === 'ADMIN' &&
    !firm.onboardingCompleted &&
    firm.subscriptionStatus !== 'EXPIRED';
  const q = useQuery({
    queryKey: ['onboarding'],
    queryFn: () => api<OnboardingResponse>('/onboarding'),
    enabled: show,
  });
  const dismiss = useMutation({
    mutationFn: () => api('/onboarding/dismiss', { method: 'POST' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['firm', 'current'] });
      toast.success('Checklist hidden');
    },
    onError: () => toast.error('Could not hide the checklist. Try again.'),
  });
  // Finishing every step completes onboarding on the API; refresh the firm so it disappears.
  const finished = !!q.data?.completed;
  useEffect(() => {
    if (finished) void qc.invalidateQueries({ queryKey: ['firm', 'current'] });
  }, [finished, qc]);

  if (!show || !q.data || q.data.completed) return null;
  const done = q.data.steps.filter((s) => s.done).length;
  const total = q.data.steps.length;
  const next = q.data.steps.find((s) => !s.done)?.key;

  return (
    <section aria-labelledby="onboarding-heading" className="mb-6">
      <Card className="overflow-hidden">
        <CardHeader
          id="onboarding-heading"
          title="Get your firm set up"
          description={`${done} of ${total} done. These take a few minutes.`}
          action={
            <Button
              variant="ghost"
              size="sm"
              disabled={dismiss.isPending}
              onClick={() => dismiss.mutate()}
            >
              Hide checklist
            </Button>
          }
        />
        <div className="h-1 bg-muted" aria-hidden>
          <div
            className="h-full bg-emerald-strong transition-[width]"
            style={{ width: `${(done / total) * 100}%` }}
          />
        </div>
        <ol className="divide-y divide-border">
          {q.data.steps.map((s, i) => {
            const step = STEPS[s.key];
            return (
              <li key={s.key} className="flex items-center gap-3 px-5 py-3.5 sm:px-6">
                <span
                  aria-hidden
                  className={cn(
                    'inline-flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                    s.done
                      ? 'bg-emerald-strong text-white'
                      : 'border border-border-strong text-muted-foreground',
                  )}
                >
                  {s.done ? <Check className="size-4" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm font-semibold', s.done && 'text-muted-foreground')}>
                    {step.title}
                  </p>
                  {!s.done ? (
                    <p className="text-[0.8125rem] text-muted-foreground">{step.hint}</p>
                  ) : null}
                </div>
                {s.done ? (
                  <span className="text-[0.8125rem] font-medium text-emerald-strong">Done</span>
                ) : (
                  <Button asChild size="sm" variant={s.key === next ? 'default' : 'outline'}>
                    <Link href={step.href} aria-label={`${step.action}: ${step.title}`}>
                      {step.action} <ArrowRight aria-hidden />
                    </Link>
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      </Card>
    </section>
  );
}
