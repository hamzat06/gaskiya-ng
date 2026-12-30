'use client';
import { CONTACTS } from '@gaskiya/shared';
import { BookOpen, CircleHelp, Keyboard, ListChecks, Mail, ScrollText } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFirm } from '@/components/firm/firm-context';
import { Dialog, DialogBody, DialogContent, DialogHeader } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { WEB_URL } from '@/lib/urls';

const SHORTCUTS: { keys: string[][]; what: string }[] = [
  {
    keys: [
      ['⌘', 'K'],
      ['Ctrl', 'K'],
    ],
    what: 'Search cases, clients and documents',
  },
  { keys: [['/']], what: 'Search (when you’re not typing in a box)' },
  { keys: [['↑'], ['↓']], what: 'Move through search results' },
  { keys: [['Enter']], what: 'Open the chosen result' },
  { keys: [['Esc']], what: 'Close search or a window' },
];

function Key({ k }: { k: string }) {
  return (
    <kbd className="inline-flex min-w-7 items-center justify-center rounded-md border border-border-strong bg-muted px-1.5 py-0.5 font-sans text-xs font-semibold">
      {k}
    </kbd>
  );
}

/** Top-bar Help: help articles, keyboard shortcuts, contact support, the setup checklist, legal pages. */
export function HelpMenu() {
  const router = useRouter();
  const { firm } = useFirm();
  const [shortcuts, setShortcuts] = useState(false);
  const checklist =
    firm.membership.role === 'ADMIN' &&
    !firm.onboardingCompleted &&
    firm.subscriptionStatus !== 'EXPIRED';
  return (
    <>
      {/* Not modal: it opens a dialog, and two modal layers leave the page blocked after closing. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          aria-label="Help"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-card text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CircleHelp className="size-5" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {checklist ? (
            <DropdownMenuItem onSelect={() => router.push('/')}>
              <ListChecks aria-hidden /> Setup checklist
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => window.open(`${WEB_URL}/help`, '_blank', 'noopener')}>
            <BookOpen aria-hidden /> Help articles
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setShortcuts(true)}>
            <Keyboard aria-hidden /> Keyboard shortcuts
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              // The firm in the subject, so support knows which one without asking.
              window.location.href = `mailto:${CONTACTS.support}?subject=${encodeURIComponent(`Help with Gaskiya: ${firm.name} (${firm.slug})`)}`;
            }}
          >
            <Mail aria-hidden /> Email support
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => window.open(`${WEB_URL}/privacy`, '_blank', 'noopener')}
          >
            <ScrollText aria-hidden /> Privacy and terms
          </DropdownMenuItem>
          <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
            Support: {CONTACTS.support}
          </p>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={shortcuts} onOpenChange={setShortcuts}>
        <DialogContent>
          <DialogHeader title="Keyboard shortcuts" description="On a computer keyboard." />
          <DialogBody>
            <ul className="divide-y divide-border">
              {SHORTCUTS.map((s) => (
                <li key={s.what} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                  <span>{s.what}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                    {s.keys.map((combo, i) => (
                      <span key={combo.join('+')} className="flex items-center gap-1">
                        {i > 0 ? <span>or</span> : null}
                        {combo.map((k) => (
                          <Key key={k} k={k} />
                        ))}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
