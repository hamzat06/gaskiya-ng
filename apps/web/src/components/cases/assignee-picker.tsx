'use client';
import { ROLE_LABEL } from '@gaskiya/shared';
import { Search, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { canAssignOthers, errorText, useDirectory } from './data';

/**
 * Who is on a case: the chosen people as chips, plus a type-to-filter list to add more. Stays
 * short with 40 colleagues, and works the same on a phone. Shared by the case form and case page.
 */
export function AssigneePicker({
  value,
  onChange,
  error,
  legend = 'Assigned to',
  framed = true,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  error?: string;
  legend?: string;
  /** False when it already sits inside a card that explains access (the case page). */
  framed?: boolean;
}) {
  const box = framed ? 'rounded-xl border border-border bg-card p-5 shadow-card sm:p-6' : '';
  const { firm } = useFirm();
  const me = firm.membership;
  const directory = useDirectory();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const listId = useId();

  if (me.role === 'STAFF') {
    return (
      <section className={`${box} text-sm`}>
        {framed ? <h2 className="text-[0.9375rem] font-semibold">{legend}</h2> : null}
        <p className="text-muted-foreground">
          You’ll be assigned to this case. An Admin or Lawyer can add others.
        </p>
      </section>
    );
  }

  const others = canAssignOthers(firm);
  const people = (directory.data?.members ?? []).filter((m) => others || m.isYou);
  const chosen = people.filter((m) => value.includes(m.membershipId));
  const needle = q.trim().toLowerCase();
  const matches = people.filter(
    (m) =>
      !value.includes(m.membershipId) &&
      (!needle ||
        m.fullName.toLowerCase().includes(needle) ||
        ROLE_LABEL[m.role].toLowerCase().startsWith(needle)),
  );
  const add = (id: string) => {
    onChange([...value, id]);
    setQ('');
    inputRef.current?.focus();
  };

  return (
    <fieldset
      className={`space-y-3 ${box}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <legend className="sr-only">{legend}</legend>
      {framed ? (
        <>
          <h2 className="text-[0.9375rem] font-semibold" aria-hidden>
            {legend}
          </h2>
          <p className="text-sm text-muted-foreground">
            {me.role === 'ADMIN'
              ? 'Admins see every case. Lawyers and Staff only see cases they are assigned to.'
              : 'You stay on cases you create. Lawyers and Staff only see cases they are assigned to.'}
          </p>
        </>
      ) : null}
      {directory.error ? (
        <Alert>{errorText(directory.error, 'Could not load your colleagues.')}</Alert>
      ) : null}

      {chosen.length ? (
        <ul aria-label="Assigned people" className="flex flex-wrap gap-2">
          {chosen.map((m) => {
            const locked = m.isYou && me.role !== 'ADMIN';
            return (
              <li
                key={m.membershipId}
                className="flex min-h-9 items-center gap-2 rounded-full border border-border bg-muted/50 py-1 pr-1 pl-1 text-sm"
              >
                <Avatar name={m.fullName} size="sm" />
                <span className="pr-1">
                  {m.fullName}
                  {m.isYou ? ' (you)' : ''}
                  <span className="text-muted-foreground"> · {ROLE_LABEL[m.role]}</span>
                </span>
                {locked ? (
                  <span className="pr-2 text-xs text-muted-foreground">Always on</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onChange(value.filter((id) => id !== m.membershipId))}
                    aria-label={`Remove ${m.fullName}`}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : directory.data ? (
        <p className="text-sm text-muted-foreground">Nobody yet. Only Admins will see this case.</p>
      ) : null}

      {others && people.length > chosen.length ? (
        <div className="space-y-2">
          <label htmlFor={inputId} className="text-sm font-medium">
            Add people
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={inputRef}
              id={inputId}
              type="search"
              className="pl-9"
              placeholder="Type a name"
              value={q}
              autoComplete="off"
              aria-controls={listId}
              aria-expanded={open}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQ(e.target.value);
                setOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOpen(false);
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (matches.length === 1) add(matches[0]!.membershipId);
                }
              }}
            />
          </div>
          {open ? (
            <ul
              id={listId}
              aria-label="Colleagues to add"
              className="max-h-60 divide-y overflow-auto rounded-md border bg-white"
            >
              {matches.length ? (
                matches.map((m) => (
                  <li key={m.membershipId}>
                    <button
                      type="button"
                      onClick={() => add(m.membershipId)}
                      aria-label={`Add ${m.fullName}`}
                      className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                    >
                      <Avatar name={m.fullName} size="sm" />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {m.fullName}
                        {m.isYou ? ' (you)' : ''}
                      </span>
                      <span className="text-[0.8125rem] text-muted-foreground">
                        {ROLE_LABEL[m.role]}
                      </span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="px-3 py-2 text-sm text-muted-foreground">
                  {needle ? `Nobody matches “${q.trim()}”.` : 'Everyone is already assigned.'}
                </li>
              )}
            </ul>
          ) : null}
        </div>
      ) : null}

      {!others ? (
        <p className="text-sm text-muted-foreground">
          Assigning colleagues comes with the Chambers plan and higher.
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </fieldset>
  );
}
