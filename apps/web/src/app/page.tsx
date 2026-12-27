import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';

export default function HomePage() {
  return (
    <main className="flex min-h-dvh flex-col">
      <header className="bg-evergreen px-4 py-4 text-white sm:px-8">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <Logo surface="dark" size="md" showDescriptor />
          <Link
            href="/login"
            className="text-sm font-medium text-white underline-offset-4 hover:underline"
          >
            Log in
          </Link>
        </div>
      </header>
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-6 px-4 py-16 sm:px-8">
        <h1 className="max-w-2xl text-4xl font-semibold text-evergreen sm:text-5xl">
          Practice management for Nigerian law firms
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          Clients, cases, hearings and documents in one place, with reminders before every court
          date.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/signup">Start your 14-day free trial</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/login">Log in</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}
