'use client';
import {
  CASE_STATUS_LABEL,
  DOCUMENT_TYPE_LABEL,
  MARK_END,
  MARK_START,
  type SearchResponse,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Briefcase, FileText, ScanSearch, Search, User } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

interface Option {
  key: string;
  href: string;
  icon: ReactNode;
  title: ReactNode;
  meta: ReactNode;
}

function useDebounced<T>(value: T, ms = 200) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Highlights the words Postgres matched, without rendering any HTML from the document. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(MARK_START);
  return (
    <>
      {parts.map((part, i) => {
        if (i === 0) return <span key={i}>{part}</span>;
        const [hit, rest] = part.split(MARK_END);
        return (
          <span key={i}>
            <mark className="rounded-sm bg-[#fdf3d7] px-0.5 text-foreground">{hit}</mark>
            {rest}
          </span>
        );
      })}
    </>
  );
}

/**
 * Top-bar search (SPEC "Search and conflict check"): cases, clients and documents, including
 * words inside documents. A combobox with grouped options: arrows move, Enter opens.
 * Opens with ⌘K / Ctrl+K or "/".
 */
export function SearchPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const term = useDebounced(q.trim());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const results = useQuery({
    queryKey: ['search', term],
    queryFn: () => api<SearchResponse>(`/search?q=${encodeURIComponent(term)}`),
    enabled: open && term.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  const groups = useMemo(() => {
    const d = term.length >= 2 ? results.data : undefined;
    const icon = (I: typeof Briefcase) => <I className="size-4" aria-hidden />;
    const g: { label: string; options: Option[] }[] = [];
    if (d?.cases.length)
      g.push({
        label: 'Cases',
        options: d.cases.map((c) => ({
          key: `case-${c.id}`,
          href: `/cases/${c.id}`,
          icon: icon(Briefcase),
          title: c.title,
          meta: [
            c.suitNumber,
            c.clientName,
            CASE_STATUS_LABEL[c.status],
            c.matchedParty ? `Party: ${c.matchedParty}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        })),
      });
    if (d?.clients.length)
      g.push({
        label: 'Clients',
        options: d.clients.map((c) => ({
          key: `client-${c.id}`,
          href: `/clients/${c.id}`,
          icon: icon(User),
          title: c.name,
          meta: c.phone ?? 'Client',
        })),
      });
    if (d?.documents.length)
      g.push({
        label: 'Documents',
        options: d.documents.map((doc) => ({
          key: `doc-${doc.id}`,
          href: `/cases/${doc.caseId}#documents`,
          icon: icon(FileText),
          title: doc.fileName,
          meta: doc.snippet ? (
            <Snippet text={doc.snippet} />
          ) : (
            `${DOCUMENT_TYPE_LABEL[doc.docType]} · ${doc.caseTitle}`
          ),
        })),
      });
    if (term.length >= 2)
      g.push({
        label: 'Conflict check',
        options: [
          {
            key: 'conflict',
            href: `/conflicts?name=${encodeURIComponent(term)}`,
            icon: icon(ScanSearch),
            title: `Run a conflict check for “${term}”`,
            meta: 'Clients and case parties, closed cases and Trash included',
          },
        ],
      });
    return g;
  }, [results.data, term]);
  const flat = groups.flatMap((g) => g.options);
  const found = flat.length > 1; // more than the conflict-check option

  useEffect(() => setActive(0), [term, results.data]);
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);

  const go = (o: Option | undefined) => {
    if (!o) return;
    setOpen(false);
    router.push(o.href);
  };
  const optionId = (i: number) => `${listId}-opt-${i}`;
  useEffect(() => {
    document.getElementById(`${listId}-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  let index = -1;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search"
        aria-keyshortcuts="Control+K Meta+K /"
        className="inline-flex size-10 items-center justify-center rounded-lg border border-border-strong bg-card text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:w-72 sm:justify-start sm:gap-2 sm:px-3 lg:w-96"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="hidden flex-1 text-left text-sm sm:inline">
          Search cases, clients, documents
        </span>
        <kbd className="hidden rounded border border-border bg-muted px-1.5 font-sans text-[0.6875rem] text-muted-foreground sm:inline">
          ⌘K
        </kbd>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          wide
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
          className="top-0 max-h-dvh rounded-none sm:top-[12vh] sm:max-h-[76vh] sm:translate-y-0 sm:rounded-2xl"
        >
          <DialogTitle className="sr-only">Search</DialogTitle>
          <div className="flex items-center gap-3 border-b border-border px-4 pr-14">
            <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label="Search cases, clients and documents"
              aria-expanded={flat.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={flat.length ? optionId(active) : undefined}
              autoComplete="off"
              spellCheck={false}
              placeholder="Case, suit number, party, client, words in a document…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (!flat.length) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => (a + 1) % flat.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => (a - 1 + flat.length) % flat.length);
                } else if (e.key === 'Home' && e.ctrlKey) {
                  setActive(0);
                } else if (e.key === 'End' && e.ctrlKey) {
                  setActive(flat.length - 1);
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  go(flat[active]);
                }
              }}
              className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
            />
          </div>

          <div className="flex-1 overflow-y-auto">
            {term.length < 2 ? (
              <p className="px-5 py-6 text-sm text-muted-foreground">
                Search case titles, suit numbers and parties, clients by name or phone, and the
                words inside documents.
              </p>
            ) : null}
            {term.length >= 2 && results.isLoading ? (
              <p role="status" className="px-5 py-6 text-sm text-muted-foreground">
                Searching…
              </p>
            ) : null}
            {term.length >= 2 && results.isError ? (
              <p role="alert" className="px-5 py-6 text-sm text-destructive">
                Search isn’t working right now. Try again.
              </p>
            ) : null}
            {term.length >= 2 && results.data && !found ? (
              <p role="status" className="px-5 pt-6 pb-2 text-sm text-muted-foreground">
                Nothing found for “{term}” in cases you can see, clients or documents.
              </p>
            ) : null}
            <div id={listId} role="listbox" aria-label="Search results" className="pb-2">
              {groups.map((g) => (
                <div key={g.label} role="group" aria-label={g.label} className="pt-2">
                  <p
                    aria-hidden
                    className="px-5 pt-2 pb-1 text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"
                  >
                    {g.label}
                  </p>
                  {g.options.map((o) => {
                    index += 1;
                    const i = index;
                    return (
                      <div
                        key={o.key}
                        id={optionId(i)}
                        role="option"
                        aria-selected={i === active}
                        onMouseMove={() => setActive(i)}
                        onClick={() => go(o)}
                        className={cn(
                          'mx-2 flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5',
                          i === active && 'bg-muted',
                        )}
                      >
                        <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-success-bg text-emerald-strong">
                          {o.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-foreground">
                            {o.title}
                          </span>
                          <span className="line-clamp-2 text-[0.8125rem] text-muted-foreground">
                            {o.meta}
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <p className="hidden border-t border-border px-5 py-2.5 text-xs text-muted-foreground sm:block">
            <kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> to move ·{' '}
            <kbd className="font-sans">Enter</kbd> to open · <kbd className="font-sans">Esc</kbd> to
            close
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
