import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';

/** Every help article, newest topics added here. The help index lists them in this order. */
export const HELP_ARTICLES = [
  {
    href: '/help/accounts-and-firms',
    title: 'Several firms and accounts',
    summary:
      'Belong to more than one firm, stay signed in to more than one email, and switch between them without signing out.',
  },
] as const;

/** Layout for a help article: a link back to Help, the title, then plain prose. */
export function HelpArticle({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <article className="mx-auto max-w-3xl px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-24">
      <Link
        href="/help"
        className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-emerald-strong hover:underline"
      >
        <ChevronLeft aria-hidden className="size-4" /> Help
      </Link>
      <h1 className="mt-4 font-display text-4xl font-semibold text-evergreen sm:text-5xl">
        {title}
      </h1>
      <p className="mt-4 text-lg leading-8 text-muted-foreground">{intro}</p>
      <div className="mt-10 space-y-4 leading-7 [&_a]:text-emerald-strong [&_a]:underline [&_h2]:pt-6 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:text-evergreen [&_h3]:pt-2 [&_h3]:font-semibold [&_li]:pl-1 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6">
        {children}
      </div>
    </article>
  );
}
