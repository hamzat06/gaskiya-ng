import { CONTACTS } from '@gaskiya/shared';
import { ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { HELP_ARTICLES } from '@/components/marketing/help-page';

export const metadata: Metadata = {
  title: 'Help',
  description: 'How to use Gaskiya: firms, accounts, cases, hearings and more.',
  alternates: { canonical: '/help' },
};

export default function HelpPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 pt-14 pb-16 sm:px-6 sm:pt-20 sm:pb-24">
      <h1 className="font-display text-4xl font-semibold text-evergreen sm:text-5xl">Help</h1>
      <p className="mt-4 text-lg leading-8 text-muted-foreground">
        Short guides to using Gaskiya. Can&apos;t find what you need? Email{' '}
        <a href={`mailto:${CONTACTS.support}`} className="text-emerald-strong underline">
          {CONTACTS.support}
        </a>
        .
      </p>
      <ul className="mt-10 divide-y divide-border rounded-xl border border-border bg-card">
        {HELP_ARTICLES.map((a) => (
          <li key={a.href}>
            <Link
              href={a.href}
              className="flex items-center gap-4 p-5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-foreground">{a.title}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{a.summary}</span>
              </span>
              <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
