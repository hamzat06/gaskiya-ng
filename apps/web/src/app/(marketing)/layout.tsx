import { CONTACT_EMAIL, SUPPORT_EMAIL } from '@gaskiya/shared';
import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';

/** Main-site pages (landing, pricing, privacy, terms): shared header and footer. */
export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-ivory">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-white/10 bg-evergreen text-ivory">
        <nav
          aria-label="Main"
          className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6"
        >
          <Link
            href="/"
            aria-label="Gaskiya home"
            className="rounded-lg focus-visible:ring-2 focus-visible:ring-champagne focus-visible:outline-none"
          >
            <Logo surface="dark" size="sm" />
          </Link>
          <div className="flex items-center gap-1 sm:gap-2">
            <Link
              href="/pricing"
              className="hidden min-h-11 items-center rounded-lg px-3 text-sm font-medium text-ivory/85 hover:bg-white/10 hover:text-ivory focus-visible:ring-2 focus-visible:ring-champagne focus-visible:outline-none sm:inline-flex"
            >
              Pricing
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-ivory/85 hover:bg-white/10 hover:text-ivory focus-visible:ring-2 focus-visible:ring-champagne focus-visible:outline-none"
            >
              Log in
            </Link>
            <Button
              asChild
              size="sm"
              className="min-h-10 bg-champagne text-evergreen hover:bg-champagne/90 focus-visible:ring-ivory"
            >
              <Link href="/signup">
                <span className="sm:hidden">Try free</span>
                <span className="hidden sm:inline">Start free trial</span>
              </Link>
            </Button>
          </div>
        </nav>
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-[1.5fr_1fr_1fr] sm:px-6">
          <div className="space-y-3">
            <Logo surface="light" size="sm" />
            <p className="max-w-xs text-sm text-muted-foreground">
              Practice management for Nigerian law firms.
            </p>
          </div>
          <nav aria-label="Footer" className="space-y-2 text-sm">
            <h2 className="font-medium">Gaskiya</h2>
            <ul className="space-y-2">
              <li>
                <Link href="/pricing" className="text-emerald-strong hover:underline">
                  Pricing
                </Link>
              </li>
              <li>
                <Link href="/help" className="text-emerald-strong hover:underline">
                  Help
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="text-emerald-strong hover:underline">
                  Privacy policy
                </Link>
              </li>
              <li>
                <Link href="/terms" className="text-emerald-strong hover:underline">
                  Terms of service
                </Link>
              </li>
            </ul>
          </nav>
          <div className="space-y-2 text-sm">
            <h2 className="font-medium">Contact</h2>
            <ul className="space-y-2">
              <li>
                <span className="text-muted-foreground">Sales and general: </span>
                <a href={`mailto:${CONTACT_EMAIL}`} className="text-emerald-strong hover:underline">
                  {CONTACT_EMAIL}
                </a>
              </li>
              <li>
                <span className="text-muted-foreground">Help with your account: </span>
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-emerald-strong hover:underline">
                  {SUPPORT_EMAIL}
                </a>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-border">
          <p className="mx-auto max-w-6xl px-4 py-4 text-xs text-muted-foreground sm:px-6">
            © {new Date().getFullYear()} Gaskiya.
          </p>
        </div>
      </footer>
    </div>
  );
}
