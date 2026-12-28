'use client';
import { Building2, LogOut, Mail } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { apexUrl, WEB_URL } from '@/lib/urls';

/**
 * "Add a firm" from the firm switcher. One login covers every firm a person belongs to,
 * so joining a firm is an invite to this email, and starting one is sign-up with the same email.
 */
export function AddFirmDialog({
  open,
  onOpenChange,
  email,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  email: string;
}) {
  const [leaving, setLeaving] = useState(false);

  const signOut = async () => {
    setLeaving(true);
    await api('/auth/logout', { method: 'POST', noRefresh: true }).catch(() => undefined);
    window.location.assign(apexUrl('/login'));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader
          title="Add a firm"
          description="All your firms sit under one login. Switch between them here, without signing out."
        />
        <DialogBody className="space-y-5">
          <section className="flex gap-3">
            <Mail className="mt-0.5 size-5 shrink-0 text-emerald" aria-hidden />
            <div className="min-w-0 space-y-1">
              <h3 className="text-sm font-semibold">Join a firm you work with</h3>
              <p className="text-sm text-muted-foreground">
                Ask an Admin of that firm to invite{' '}
                <span className="font-medium break-all text-foreground">{email}</span>. Open the
                link in the invite email and the firm appears in this list.
              </p>
            </div>
          </section>

          <section className="flex gap-3">
            <Building2 className="mt-0.5 size-5 shrink-0 text-emerald" aria-hidden />
            <div className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold">Create a new firm</h3>
              <p className="text-sm text-muted-foreground">
                For your own chambers. It is separate from your current firms, with its own members,
                cases and subscription.
              </p>
              <Button
                size="sm"
                onClick={() => window.location.assign(`${WEB_URL}/signup?add-firm=1`)}
              >
                Create a firm
              </Button>
            </div>
          </section>

          <section className="flex gap-3 border-t border-border pt-4">
            <LogOut className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold">Invited with a different email?</h3>
              <p className="text-sm text-muted-foreground">
                Ask the firm to invite this email instead, so all your firms stay under one login.
                Or sign out and sign in with the other email.
              </p>
              <Button size="sm" variant="outline" disabled={leaving} onClick={signOut}>
                Sign out
              </Button>
            </div>
          </section>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
