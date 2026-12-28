'use client';
import {
  ANTI_PHISHING_LINE,
  CASE_LINK_CODE_MINUTES,
  CASE_LINK_VIEW_MINUTES,
  type CaseLinkCodeSent,
  type CaseLinkView,
  formatDateKey,
  formatTime,
} from '@gaskiya/shared';
import { CalendarDays, Landmark, MessageSquareText, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Logo } from '@/components/brand/logo';
import { StatusBadge } from '@/components/cases/status-badge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api, ApiError } from '@/lib/api';

/** Kept in this tab only (sessionStorage): the link and the 30-minute visit after the right code. */
const KEY = 'gaskiya:case-update';
interface Kept {
  token: string;
  visit?: string;
  visitExpiresAt?: string;
}
const keep = (k: Kept) => sessionStorage.setItem(KEY, JSON.stringify(k));
const kept = (): Kept | null => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Kept | null;
  } catch {
    return null;
  }
};

type State =
  | { kind: 'loading' }
  | { kind: 'gone'; message: string }
  | { kind: 'start'; token: string }
  | { kind: 'code'; token: string; sent: CaseLinkCodeSent }
  | { kind: 'view'; token: string; view: CaseLinkView };

const GONE = "This link doesn't work any more. Ask your lawyer for a new one.";

/**
 * gaskiya.ng/case-update#<token>: a client follows one case with no account (SPEC "Case update
 * link"). The token is in the fragment, which browsers never send to a server, and leaves the
 * address bar as soon as it's read. Every visit needs a 6-digit code from the client's email;
 * after the right code the page stays open 30 minutes in this tab.
 */
export default function CaseUpdatePage() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');

  // Opens once per page load, even where React runs effects twice: every view is audited.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const fromUrl = window.location.hash.slice(1);
    if (fromUrl) history.replaceState(null, '', window.location.pathname);
    const k = kept();
    const token = fromUrl || k?.token;
    if (!token) {
      setState({
        kind: 'gone',
        message: "This link isn't complete. Open it again from the email.",
      });
      return;
    }
    // A different link in this tab starts afresh.
    if (k?.token !== token) keep({ token });
    const visit = k?.token === token ? k.visit : undefined;
    if (!visit || !k?.visitExpiresAt || Date.parse(k.visitExpiresAt) <= Date.now()) {
      setState({ kind: 'start', token });
      return;
    }
    api<CaseLinkView>('/case-link/view', { body: { token, visit }, noRefresh: true })
      .then((view) => setState({ kind: 'view', token, view }))
      .catch((e: unknown) => fail(e, token));
  }, []);

  function fail(e: unknown, token: string) {
    if (e instanceof ApiError && e.code === 'LINK_GONE') {
      sessionStorage.removeItem(KEY);
      setState({ kind: 'gone', message: GONE });
    } else if (e instanceof ApiError && e.code === 'VISIT_ENDED') {
      keep({ token });
      setState({ kind: 'start', token });
    } else {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  }

  async function sendCode(token: string) {
    setBusy(true);
    setError('');
    try {
      const sent = await api<CaseLinkCodeSent>('/case-link/code', {
        body: { token },
        noRefresh: true,
      });
      setCode('');
      setState({ kind: 'code', token, sent });
    } catch (e) {
      fail(e, token);
    } finally {
      setBusy(false);
    }
  }

  async function view(token: string) {
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const v = await api<CaseLinkView>('/case-link/view', {
        body: { token, code },
        noRefresh: true,
      });
      keep({ token, visit: v.visit, visitExpiresAt: v.visitExpiresAt });
      setState({ kind: 'view', token, view: v });
    } catch (e) {
      fail(e, token);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-ivory">
      <header className="bg-evergreen text-ivory">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo surface="dark" size="sm" />
          <span className="text-[0.8125rem] text-ivory/80">Case update</span>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-2xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
        {state.kind === 'loading' ? (
          <p role="status" className="text-sm text-muted-foreground">
            Opening your case update…
          </p>
        ) : state.kind === 'gone' ? (
          <Panel title="This link doesn't work">
            <p className="text-sm">{state.message}</p>
          </Panel>
        ) : state.kind === 'start' ? (
          <Panel title="See your case update">
            <p className="text-sm text-muted-foreground">
              To keep your matter private, we email you a 6-digit code each time you open this page.
            </p>
            {error ? <Alert>{error}</Alert> : null}
            <Button
              className="w-full sm:w-auto"
              disabled={busy}
              onClick={() => void sendCode(state.token)}
            >
              {busy ? 'Sending…' : 'Email me a code'}
            </Button>
          </Panel>
        ) : state.kind === 'code' ? (
          <Panel title="Enter your code">
            <p className="text-sm text-muted-foreground">
              We sent a code to{' '}
              <span className="font-medium text-foreground">{state.sent.sentTo}</span>. It works for{' '}
              {CASE_LINK_CODE_MINUTES} minutes.
            </p>
            {error ? <Alert>{error}</Alert> : null}
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void view(state.token);
              }}
              noValidate
            >
              <Field id="code" label="6-digit code">
                <Input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  className="max-w-40 font-mono text-lg tracking-[0.3em]"
                />
              </Field>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="submit" disabled={busy}>
                  {busy ? 'Checking…' : 'View my case update'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void sendCode(state.token)}
                >
                  Send a new code
                </Button>
              </div>
            </form>
          </Panel>
        ) : (
          <CaseView view={state.view} />
        )}

        <p className="mt-6 flex items-start gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-strong" aria-hidden />
          {ANTI_PHISHING_LINE}
        </p>
      </main>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-6 shadow-lift sm:p-8">
      <h1 className="font-display text-2xl font-semibold text-evergreen">{title}</h1>
      {children}
    </section>
  );
}

function CaseView({ view }: { view: CaseLinkView }) {
  const next = view.nextHearing;
  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-6 shadow-lift sm:p-8">
        <p className="text-[0.8125rem] font-medium text-muted-foreground">From {view.firmName}</p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-evergreen">
          {view.clientTitle}
        </h1>
        <div className="mt-3 flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Status:</span>
          <StatusBadge status={view.status} />
        </div>
      </div>

      <dl className="grid gap-4 sm:grid-cols-2">
        <Item icon={CalendarDays} label="Next hearing">
          {next ? (
            <>
              {formatDateKey(next.date)}
              {next.time ? `, ${formatTime(next.time)}` : ''}
              <span className="block text-[0.8125rem] font-normal text-muted-foreground">
                Lagos time
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">No date fixed yet</span>
          )}
        </Item>
        <Item icon={Landmark} label="Court">
          {view.court ?? <span className="text-muted-foreground">Not set yet</span>}
        </Item>
      </dl>

      <div className="rounded-2xl border border-border bg-card p-6">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquareText className="size-4 text-emerald" aria-hidden /> Latest update from your
          lawyer
        </h2>
        {view.update ? (
          <>
            <p className="mt-2 text-[0.9375rem] leading-relaxed whitespace-pre-line">
              {view.update.text}
            </p>
            <p className="mt-2 text-[0.8125rem] text-muted-foreground">
              After the hearing on {formatDateKey(view.update.date)}
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">No update yet.</p>
        )}
      </div>

      <p className="text-[0.8125rem] text-muted-foreground">
        Questions about your matter? Contact {view.firmName} directly. This page stays open in this
        tab for {CASE_LINK_VIEW_MINUTES} minutes; after that, we email you a new code.
      </p>
    </section>
  );
}

function Item({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof CalendarDays;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <dt className="flex items-center gap-2 text-[0.8125rem] font-medium text-muted-foreground">
        <Icon className="size-4 text-emerald" aria-hidden /> {label}
      </dt>
      <dd className="mt-1 text-[0.9375rem] font-semibold">{children}</dd>
    </div>
  );
}
