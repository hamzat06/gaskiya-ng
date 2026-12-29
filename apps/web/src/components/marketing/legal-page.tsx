import { TriangleAlert } from 'lucide-react';
import { siteSettings } from '@/lib/site';

/**
 * Layout for the privacy policy and terms. Both are drafts until a lawyer has reviewed them
 * (SPEC "Outside services": legal pages reviewed before live payments), and say so at the top.
 */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  /** e.g. "27 December 2026" */
  updated: string;
  children: React.ReactNode;
}) {
  return (
    <article className="mx-auto max-w-3xl px-4 pt-14 pb-16 sm:px-6 sm:pt-20 sm:pb-24">
      <h1 className="font-display text-4xl font-semibold text-evergreen sm:text-5xl">{title}</h1>
      <p className="mt-3 text-sm text-muted-foreground">Last updated {updated}</p>
      <div
        role="note"
        className="mt-6 flex gap-3 rounded-xl border border-[#ecd9a8] bg-warning-bg p-4 text-warning-fg"
      >
        <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
        <p>
          <strong>Draft.</strong> A lawyer is reviewing this page. It may change before Gaskiya
          takes live payments.
        </p>
      </div>
      <div className="mt-10 space-y-4 leading-7 [&_a]:text-emerald-strong [&_a]:underline [&_h2]:pt-6 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:text-evergreen [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6">
        {children}
      </div>
    </article>
  );
}

/** "Gaskiya is provided by {company} (RC …), {address}." Nothing while COMPANY_NAME is empty. */
export function CompanyDetails() {
  const { company } = siteSettings();
  if (!company) return null;
  return (
    <p>
      Gaskiya is provided by {company.name}
      {company.rcNumber ? ` (RC ${company.rcNumber})` : ''}
      {company.address ? `, ${company.address}` : ''}.
    </p>
  );
}
