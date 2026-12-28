'use client';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useCanGoBack, useGoBack } from '@/lib/navigation';

/**
 * "Back" goes to the previous page, like the browser's back button. With nothing in the app to
 * go back to (opened from an email or a bookmark), it's a link to `href`, named by `label`.
 */
export function BackLink({ href, label }: { href: string; label: string }) {
  const canGoBack = useCanGoBack();
  const goBack = useGoBack();
  return (
    <Link
      href={href}
      onClick={(e) => {
        if (!canGoBack || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        goBack(href);
      }}
      className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {canGoBack ? 'Back' : label}
    </Link>
  );
}
