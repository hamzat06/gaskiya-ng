import { headers } from 'next/headers';

/** Day 1 wildcard-domain check: shows the slug proxy.ts read from the host. */
export default async function HomePage() {
  const h = await headers();
  const slug = h.get('x-firm-slug');
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'unknown';

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 p-6">
      <div className="rounded-lg bg-evergreen p-6 text-white">
        <h1 className="text-3xl font-semibold">
          Gaskiya<span className="text-champagne">.</span>
        </h1>
        <p className="mt-1 text-sm text-white/80">Practice management for Nigerian law firms</p>
      </div>

      <section className="rounded-lg border bg-card p-6" aria-labelledby="slug-heading">
        <h2 id="slug-heading" className="text-lg font-semibold">
          Subdomain check
        </h2>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Host</dt>
          <dd className="font-mono break-all" data-testid="host">
            {host}
          </dd>
          <dt className="text-muted-foreground">Firm slug</dt>
          <dd className="font-mono" data-testid="slug">
            {slug ? (
              <span className="font-semibold text-emerald-strong">{slug}</span>
            ) : (
              <span>None (main site)</span>
            )}
          </dd>
        </dl>
      </section>
    </main>
  );
}
