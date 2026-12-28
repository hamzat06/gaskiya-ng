'use client';
import { Building2, Mail, UserPlus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { WEB_URL } from '@/lib/urls';
import { addAccountUrl } from './accounts';

/**
 * "Add a firm" from the firm switcher: join one by invite to this email, start one, or sign in
 * to another email alongside this one (several accounts in one browser).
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader
          title="Add a firm"
          description="Every firm you add shows in the switcher. Move between them without signing out."
        />
        <DialogBody className="divide-y divide-border py-0">
          <Option icon={<Mail />} title="Join a firm you work with">
            <p>Ask an Admin of that firm to invite this email:</p>
            {/* Long addresses wrap after the @, never mid-word. */}
            <p className="mt-2 rounded-lg bg-muted px-3 py-2 font-medium break-words text-foreground">
              {email.split('@')[0]}
              <wbr />@{email.split('@').slice(1).join('@')}
            </p>
            <p className="mt-2">Open the link in the invite email and the firm shows up here.</p>
          </Option>

          <Option icon={<Building2 />} title="Create a new firm">
            <p>
              For your own chambers. It has its own members, cases and subscription, separate from
              your other firms.
            </p>
            <Button
              size="sm"
              className="mt-3"
              onClick={() => window.location.assign(`${WEB_URL}/signup?add-firm=1`)}
            >
              Create a firm
            </Button>
          </Option>

          <Option icon={<UserPlus />} title="Invited with a different email?">
            <p>
              Sign in to that email as another account. You stay signed in here, and its firms show
              in this switcher under that email.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => window.location.assign(addAccountUrl())}
            >
              Add another account
            </Button>
          </Option>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function Option({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex gap-3 py-5">
      <span className="mt-0.5 shrink-0 text-emerald [&_svg]:size-5" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        <div className="mt-1 text-sm text-muted-foreground">{children}</div>
      </div>
    </section>
  );
}
