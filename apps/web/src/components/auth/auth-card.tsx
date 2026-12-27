import Link from 'next/link';
import { Logo } from '@/components/brand/logo';

/** Centered card used by every main-site auth screen. Works on a phone first. */
export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <main className="relative isolate flex min-h-dvh flex-col items-center px-4 py-8 sm:justify-center">
      {/* A quiet evergreen band behind the card: the brand without colouring any text. */}
      <div aria-hidden className="absolute inset-x-0 top-0 -z-10 h-[42dvh] min-h-56 bg-evergreen" />
      <Link href="/" className="mb-6" aria-label="Gaskiya home">
        <Logo surface="dark" size="md" />
      </Link>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-lift">
        <div aria-hidden className="h-1 bg-champagne" />
        <div className="p-6 sm:p-8">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] text-evergreen">
            {title}
          </h1>
          {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
      </div>
      {footer ? (
        <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div>
      ) : null}
    </main>
  );
}
