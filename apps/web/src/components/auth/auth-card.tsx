import { BellRing, ShieldCheck, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { Logo } from '@/components/brand/logo';

/**
 * Layout for every main-site auth screen.
 * Laptop: an evergreen brand panel on the left, the form on ivory on the right.
 * Phone: a patterned evergreen band with the card overlapping it, form first.
 */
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
    <div className="min-h-dvh lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <BrandPanel />
      <main className="relative isolate flex min-h-dvh flex-col items-center px-4 py-8 sm:justify-center lg:px-12">
        {/* Phone and tablet: the brand as a band behind the card. */}
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 -z-10 h-[40dvh] min-h-56 overflow-hidden bg-evergreen lg:hidden"
        >
          <BrandTexture />
        </div>
        <Link href="/" className="mb-6 lg:hidden" aria-label="Gaskiya home">
          <Logo surface="dark" size="md" />
        </Link>
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-lift">
          <div
            aria-hidden
            className="h-1 bg-linear-to-r from-champagne via-[#e2c48a] to-champagne"
          />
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
    </div>
  );
}

/** Fine diamond lattice with gold points, fading out, plus two soft glows. Decoration only. */
function BrandTexture() {
  return (
    <>
      <div className="auth-lattice absolute inset-0" />
      <div className="absolute -top-32 -left-24 size-96 rounded-full bg-emerald/25 blur-3xl" />
      <div className="absolute -right-20 -bottom-40 size-80 rounded-full bg-champagne/15 blur-3xl" />
    </>
  );
}

const FEATURES = [
  { icon: BellRing, text: 'An email reminder the day before every hearing, and a 7 am digest.' },
  { icon: ShieldCheck, text: 'Each firm’s records kept apart. Documents stay private.' },
  { icon: Smartphone, text: 'Made to check hearings on your phone, at court.' },
];

function BrandPanel() {
  return (
    <aside className="relative isolate hidden h-dvh overflow-hidden bg-evergreen text-ivory lg:sticky lg:top-0 lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      <div aria-hidden className="absolute inset-0 -z-10">
        <BrandTexture />
      </div>

      <Link href="/" aria-label="Gaskiya home" className="self-start">
        <Logo surface="dark" size="md" showDescriptor />
      </Link>

      <div className="max-w-lg">
        <p className="text-xs font-semibold tracking-[0.2em] text-champagne uppercase">
          For Nigerian law firms
        </p>
        <p className="mt-4 font-display text-[2.75rem] leading-[1.08] font-semibold tracking-[-0.02em] xl:text-5xl">
          Never miss a day <br />
          in court.
        </p>
        <p className="mt-4 text-[0.9375rem] leading-relaxed text-ivory/75">
          Clients, cases, hearings and notes in one place, shared with the people who work on them.
        </p>

        <HearingPreview />

        <ul className="mt-10 space-y-3.5">
          {FEATURES.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-3 text-sm text-ivory/85">
              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/8 ring-1 ring-white/10">
                <Icon className="size-3.5 text-emerald" aria-hidden />
              </span>
              <span className="pt-1">{text}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="text-xs text-ivory/60">All dates and times are in Lagos time.</p>
    </aside>
  );
}

/** An illustration of the hearings list, not live data. */
function HearingPreview() {
  const rows = [
    { time: '9:00', purpose: 'Mention', court: 'Federal High Court, Lagos', tone: 'emerald' },
    { time: '11:30', purpose: 'Ruling', court: 'High Court of Lagos State, Ikeja', tone: 'gold' },
  ] as const;
  return (
    <div
      aria-hidden
      className="mt-8 rounded-2xl bg-white/6 p-4 ring-1 ring-white/10 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between px-1 pb-3">
        <span className="text-xs font-semibold tracking-wide text-ivory/90">Today in court</span>
        <span className="rounded-full bg-emerald/20 px-2 py-0.5 text-[0.6875rem] font-medium text-[#8fe3c2]">
          2 hearings
        </span>
      </div>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.time} className="flex items-center gap-3 rounded-xl bg-white/6 p-3">
            <span
              className={
                r.tone === 'emerald'
                  ? 'w-14 shrink-0 rounded-lg bg-emerald/20 py-1.5 text-center text-sm font-semibold text-[#8fe3c2]'
                  : 'w-14 shrink-0 rounded-lg bg-champagne/20 py-1.5 text-center text-sm font-semibold text-[#ecd3a3]'
              }
            >
              {r.time}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-ivory">{r.purpose}</span>
              <span className="block truncate text-xs text-ivory/65">{r.court}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
