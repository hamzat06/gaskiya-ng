import { SUPPORT_EMAIL } from '@gaskiya/shared';
import {
  ArrowRight,
  CalendarClock,
  Check,
  FileLock2,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Faq } from '@/components/marketing/faq';
import { PricingTable } from '@/components/marketing/pricing-table';
import { PhoneShot, Shot } from '@/components/marketing/shot';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = {
  title: { absolute: 'Gaskiya · Practice management for Nigerian law firms' },
  description:
    'Cases, hearings, clients and documents for your chambers in one place, with an email reminder the day before every court date. 14-day free trial.',
  alternates: { canonical: '/' },
};

const SAFEGUARDS = [
  {
    icon: ShieldCheck,
    text: 'Each firm’s records are kept apart. No other firm can see or search them.',
  },
  {
    icon: FileLock2,
    text: 'Documents are stored privately. Each download is checked and uses a link that expires after 5 minutes.',
  },
  {
    icon: Users,
    text: 'Every person has their own login with a verified email address. Add two-step login with a phone app, and require it for the whole firm.',
  },
  {
    icon: Trash2,
    text: 'Deleted clients, cases and documents stay in Trash for 30 days, so mistakes can be undone.',
  },
];

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="mt-6 space-y-3 text-[1.0625rem]">
      {items.map((t) => (
        <li key={t} className="flex gap-3">
          <Check aria-hidden className="mt-1 size-5 shrink-0 text-emerald-strong" />
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-3 text-sm font-semibold tracking-[0.14em] text-emerald-strong uppercase">
      {children}
    </p>
  );
}

/** The email a lawyer gets the day before court, drawn over the hero screenshot. Made-up case. */
function ReminderCard() {
  return (
    <figure
      aria-label="Example reminder email"
      className="absolute bottom-6 left-1/2 w-[17.5rem] -translate-x-1/2 rounded-xl border border-border bg-card p-4 text-left shadow-[0_18px_40px_-12px_rgb(1_40_33/0.35)] sm:bottom-10 sm:left-6 sm:w-80 sm:translate-x-0 lg:-left-6"
    >
      <figcaption className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <span className="inline-flex size-6 items-center justify-center rounded-md bg-evergreen text-ivory">
          <CalendarClock aria-hidden className="size-3.5" />
        </span>
        Gaskiya reminder · 24 hours ahead
      </figcaption>
      <p className="mt-3 text-sm font-semibold text-foreground">Tomorrow, 9:00 am</p>
      <p className="mt-0.5 text-sm text-foreground">Okafor v. Bello</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        FHC/L/CS/412/2026 · Federal High Court, Lagos
      </p>
    </figure>
  );
}

const COURT_TYPES = [
  'Court of Appeal',
  'Federal High Court',
  'State High Courts',
  'Magistrates’ Courts',
];

/** The courts already in Gaskiya's lists, so nobody types them in. */
function CourtStrip() {
  return (
    <div className="border-y border-border bg-card">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-3 px-4 py-6 text-center sm:flex-row sm:justify-center sm:gap-6 sm:px-6">
        <p className="text-sm font-semibold text-evergreen">
          Court lists ready for Lagos, Abuja and Port Harcourt
        </p>
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {COURT_TYPES.map((c) => (
            <li key={c} className="flex items-center gap-4">
              <span aria-hidden className="hidden size-1 rounded-full bg-champagne sm:block" />
              {c}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      {/* Hero: evergreen, with the product overlapping the band's lower edge. */}
      <section className="relative">
        <div className="relative overflow-hidden bg-evergreen text-ivory">
          <div aria-hidden className="auth-lattice absolute inset-0" />
          <div className="relative mx-auto max-w-6xl px-4 pt-12 sm:px-6 sm:pt-16">
            <div className="mx-auto max-w-3xl text-center">
              <h1 className="font-display text-[2.6rem] leading-[1.1] font-semibold tracking-tight text-balance sm:text-7xl">
                Never miss a{' '}
                <span className="underline decoration-champagne decoration-[5px] underline-offset-[10px] [text-decoration-skip-ink:none] sm:decoration-[7px] sm:underline-offset-[14px]">
                  court date
                </span>
                .
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-lg text-pretty text-ivory/80 sm:text-xl">
                Cases, hearings, clients and documents for your chambers in one place. Every lawyer
                on a case gets an email the day before it’s in court.
              </p>
              <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
                <Button
                  asChild
                  size="lg"
                  className="bg-champagne text-evergreen hover:bg-champagne/90 focus-visible:ring-ivory"
                >
                  <Link href="/signup">
                    Start your 14-day free trial <ArrowRight aria-hidden />
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="border-white/30 bg-transparent text-ivory shadow-none hover:bg-white/10 hover:text-ivory"
                >
                  <Link href="/pricing">See pricing</Link>
                </Button>
              </div>
              <p className="mt-4 text-sm text-ivory/70">
                No card needed. Every feature is open during the trial.
              </p>
            </div>
          </div>
          {/* Fills the space down to the screenshot, which starts inside the band. */}
          <div className="h-10 sm:h-14" />
        </div>
        <div className="relative pb-14 sm:pb-20">
          <div aria-hidden className="absolute inset-x-0 top-0 h-[42%] bg-evergreen" />
          <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
            <div className="relative">
              <Shot
                src="/marketing/dashboard.png"
                alt="The Gaskiya dashboard: today’s hearings with times and suit numbers, quick actions and the week ahead."
                priority
                className="hidden sm:block"
              />
              <PhoneShot
                src="/marketing/phone-dashboard.png"
                alt="The Gaskiya dashboard on a phone, showing today’s hearings."
                priority
                className="mx-auto w-full max-w-[300px] sm:hidden"
              />
              <ReminderCard />
            </div>
          </div>
        </div>
        <CourtStrip />
      </section>

      {/* Hearings, on the phone */}
      <section aria-labelledby="hearings" className="py-20 sm:py-28">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 sm:px-6 md:grid-cols-[1fr_340px] lg:gap-24">
          <div>
            <Kicker>Hearings</Kicker>
            <h2
              id="hearings"
              className="font-display text-3xl leading-tight font-semibold text-evergreen sm:text-5xl"
            >
              The day’s list, in your pocket at court.
            </h2>
            <p className="mt-5 text-lg text-muted-foreground">
              Check what’s on while you wait for your matter to be called. When the court rises,
              record the outcome and the next date. Everyone on the case sees it straight away.
            </p>
            <Bullets
              items={[
                'An email the day before each hearing, and a 7 am summary of the day',
                'Hearings that still need an outcome stay listed until someone records one',
                'Works in your phone’s browser. Nothing to install',
              ]}
            />
          </div>
          <PhoneShot
            src="/marketing/phone-hearings.png"
            alt="The hearings list on a phone, grouped into today, tomorrow and later dates."
            className="mx-auto w-full max-w-[320px]"
          />
        </div>
      </section>

      {/* Case page */}
      <section aria-labelledby="cases" className="border-y border-border bg-card py-20 sm:py-28">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <Kicker>Cases</Kicker>
            <h2
              id="cases"
              className="font-display text-3xl leading-tight font-semibold text-evergreen sm:text-5xl"
            >
              Everything about a matter on one page.
            </h2>
            <p className="mt-5 text-lg text-muted-foreground">
              Suit number, court, judge, parties, every hearing, notes and documents, and who is
              working on it. Upload processes, briefs and exhibits up to 50 MB each.
            </p>
          </div>
          <Shot
            src="/marketing/case-crop.png"
            crop={0.724}
            alt="A case page showing the next hearing, an upcoming trial date, documents and the assigned lawyers."
            className="mt-12"
          />
        </div>
      </section>

      {/* Conflict check and access */}
      <section aria-labelledby="conflicts" className="py-20 sm:py-28">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-2 lg:gap-16">
          <div>
            <Kicker>Conflict check</Kicker>
            <h2
              id="conflicts"
              className="font-display text-3xl leading-tight font-semibold text-evergreen sm:text-5xl"
            >
              Check for conflicts before you accept a brief.
            </h2>
            <p className="mt-5 text-lg text-muted-foreground">
              Type a person or company and see every client and party with a similar name, including
              closed cases and anything in Trash.
            </p>
            <Bullets
              items={[
                'Admins see every case in the firm',
                'Lawyers and staff see only the cases they’re assigned to, in lists, search and documents',
                'One search across cases, clients and documents',
              ]}
            />
          </div>
          <Shot
            src="/marketing/conflicts-crop.png"
            alt="A conflict check for “Ogunleye” finding a defendant in an existing case."
            crop={0.444}
          />
        </div>
      </section>

      {/* Safeguards */}
      <section
        aria-labelledby="safeguards"
        className="relative overflow-hidden bg-evergreen py-20 text-ivory sm:py-28"
      >
        <div aria-hidden className="auth-lattice absolute inset-0" />
        <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <p className="mb-3 text-sm font-semibold tracking-[0.14em] text-champagne uppercase">
              Confidentiality
            </p>
            <h2
              id="safeguards"
              className="font-display text-3xl leading-tight font-semibold sm:text-5xl"
            >
              Your clients’ files stay private.
            </h2>
          </div>
          <ul className="mt-12 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {SAFEGUARDS.map((s) => (
              <li key={s.text} className="flex gap-4 border-t border-white/15 pt-6">
                <s.icon aria-hidden className="mt-1 size-5 shrink-0 text-champagne" />
                <p className="text-lg text-ivory/90">{s.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Pricing */}
      <section aria-labelledby="plans" className="py-20 sm:py-28">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="text-center">
            <h2
              id="plans"
              className="font-display text-3xl font-semibold text-evergreen sm:text-5xl"
            >
              Plans for one lawyer or a whole chambers.
            </h2>
            <p className="mt-4 text-lg text-muted-foreground">
              Free for 14 days, then monthly or yearly. Two months free when you pay yearly.
            </p>
          </div>
          <div className="mt-12">
            <PricingTable headingLevel={3} />
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section aria-labelledby="faq" className="pb-20 sm:pb-28">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2
            id="faq"
            className="mb-8 text-center font-display text-3xl font-semibold text-evergreen sm:text-4xl"
          >
            Questions
          </h2>
          <Faq
            items={[
              {
                q: 'How does the free trial work?',
                a: 'Sign up with your email and you get 14 days with every feature, no card needed. Choose a plan any time during the trial; the days you have left are kept. If you don’t, your firm becomes read-only until you pay. Nothing is deleted.',
              },
              {
                q: 'I practise alone. Is Gaskiya for me?',
                a: 'Yes. Choose “Just me” when you sign up. The Solo plan is for one lawyer, and you can move to the Chambers plan when you take on colleagues.',
              },
              {
                q: 'Can my staff see every case?',
                a: 'Only if you make them an Admin. Lawyers and staff see only the cases they are assigned to, everywhere in the app, including search and documents.',
              },
              {
                q: 'What if someone gets hold of a password?',
                a: 'Turn on two-step login: after the password, Gaskiya asks for a 6-digit code from an authenticator app on your phone, so a password alone isn’t enough. Admins can require it for everyone in the firm. It comes with every plan.',
              },
              {
                q: 'Do reminders come by SMS or WhatsApp?',
                a: 'Reminders come by email for now. SMS and WhatsApp are on the way and will appear in your notification settings when they are ready.',
              },
              {
                q: 'How do I pay?',
                a: 'By card through Paystack, monthly or yearly. Your plan renews automatically, and you can cancel at any time. You keep access until the end of the period you paid for.',
              },
              {
                q: 'Who do I talk to if I get stuck?',
                a: (
                  <>
                    Write to{' '}
                    <a href={`mailto:${SUPPORT_EMAIL}`} className="text-emerald-strong underline">
                      {SUPPORT_EMAIL}
                    </a>{' '}
                    and a person will reply.
                  </>
                ),
              },
            ]}
          />
        </div>
      </section>

      {/* Final call to action */}
      <section className="relative overflow-hidden bg-evergreen py-20 text-center text-ivory sm:py-24">
        <div aria-hidden className="cta-lattice absolute inset-0" />
        <div className="relative mx-auto max-w-2xl px-4 sm:px-6">
          <h2 className="font-display text-3xl font-semibold sm:text-5xl">
            Add your first case today.
          </h2>
          <p className="mt-4 text-lg text-ivory/80">
            Set up takes a few minutes. You’ll get a reminder before its next hearing.
          </p>
          <Button asChild size="lg" className="mt-8">
            <Link href="/signup">
              Start your 14-day free trial <ArrowRight aria-hidden />
            </Link>
          </Button>
        </div>
      </section>
    </>
  );
}
