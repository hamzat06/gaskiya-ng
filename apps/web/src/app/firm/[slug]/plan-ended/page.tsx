'use client';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useFirm } from '@/components/firm/firm-context';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';

/** SPEC: an expired firm gets "a page explaining how to pay". Everyone can open it. */
export default function PlanEndedPage() {
  const { firm } = useFirm();
  const admin = firm.membership.role === 'ADMIN';
  const ended = firm.subscriptionStatus === 'EXPIRED';
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title={ended ? 'Your firm’s plan has ended' : 'Your firm’s plan is active'}
        description={
          ended
            ? `${firm.name} is read-only until a plan is paid for.`
            : 'Nothing to do here: everything is working.'
        }
      />
      {ended ? (
        <Card className="space-y-5 px-5 py-5 sm:px-6">
          <div className="flex gap-3">
            <Lock className="mt-0.5 size-5 shrink-0 text-emerald" aria-hidden />
            <div className="space-y-2 text-sm">
              <p className="font-semibold">What still works</p>
              <p className="text-muted-foreground">
                Everyone can still sign in and see cases, hearings, clients, notes and documents,
                and download files. Nothing has been deleted.
              </p>
              <p className="font-semibold">What’s paused</p>
              <p className="text-muted-foreground">
                Adding or changing anything, uploading documents, inviting people, and hearing
                reminders, until a plan is paid for.
              </p>
            </div>
          </div>
          <div className="border-t border-border pt-4 text-sm">
            {admin ? (
              <>
                <p className="mb-3">
                  As an Admin, you can choose a plan and pay by card on Paystack. Everything works
                  again as soon as the payment goes through.
                </p>
                <Button asChild>
                  <Link href="/settings/billing">Choose a plan</Link>
                </Button>
              </>
            ) : (
              <p>
                Only an Admin of {firm.name} can choose a plan. Let them know; everything works
                again as soon as they pay.
              </p>
            )}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
