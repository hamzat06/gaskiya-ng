'use client';
import type {
  ImportCaseRow,
  ImportChoice,
  ImportClientRow,
  ImportPartyRow,
  ImportPreviewResponse,
  ImportRowState,
  ImportSummary,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Download, Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Pager } from '@/components/ui/pager';
import { Select } from '@/components/ui/select';
import { ListSkeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { downloadFile } from '@/lib/download';

const PAGE = 50;

type AnyRow =
  | ({ sheet: 'clients' } & ImportClientRow)
  | ({ sheet: 'cases' } & ImportCaseRow)
  | ({ sheet: 'parties' } & ImportPartyRow);

const SHEET_NAME = { clients: 'Clients', cases: 'Cases', parties: 'Parties' } as const;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`;

/** "2 clients, 3 cases and 1 party", leaving out the noughts. */
export function listCounts(parts: [number, string, string?][]): string {
  const words = parts.filter(([n]) => n > 0).map(([n, one, many]) => plural(n, one, many));
  if (words.length <= 1) return words[0] ?? 'nothing';
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/**
 * The checked rows of an import, before anything is saved: what each row becomes, the questions
 * to answer, the rows left out and why. Confirm saves it all in one go.
 */
export function ImportPreview({
  imp,
  onCancelled,
}: {
  imp: ImportSummary;
  onCancelled: () => void;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['import-preview', imp.id],
    queryFn: () => api<ImportPreviewResponse>(`/imports/${imp.id}/preview`),
    staleTime: Infinity,
  });
  // Answers as the Admin gives them; each one is saved straight away.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const choices = useMemo(() => ({ ...q.data?.choices, ...answers }), [q.data, answers]);
  const save = useMutation({
    mutationFn: (next: Record<string, string>) =>
      api<{ choices: Record<string, string> }>(`/imports/${imp.id}/choices`, {
        method: 'PUT',
        body: { choices: next },
      }),
    onError: (e, next) => {
      setAnswers((prev) => {
        const out = { ...prev };
        for (const k of Object.keys(next)) delete out[k];
        return out;
      });
      toast.error(errorText(e, 'Could not save that choice. Please try again.'));
    },
  });
  const answer = (next: Record<string, string>) => {
    setAnswers((prev) => ({ ...prev, ...next }));
    save.mutate(next);
  };

  const p = q.data?.preview;
  const all: AnyRow[] = useMemo(
    () =>
      p
        ? [
            ...p.clients.map((r) => ({ sheet: 'clients' as const, ...r })),
            ...p.cases.map((r) => ({ sheet: 'cases' as const, ...r })),
            ...p.parties.map((r) => ({ sheet: 'parties' as const, ...r })),
          ]
        : [],
    [p],
  );
  const chosen = (c: ImportChoice) => {
    const v = choices[c.key] ?? c.defaultValue;
    return v !== null && c.options.some((o) => o.value === v) ? v : null;
  };
  const asking = all.filter((r) => r.state !== 'PROBLEM' && r.choice);
  const unanswered = asking.filter((r) => chosen(r.choice!) === null);
  const problems = all.filter((r) => r.state === 'PROBLEM');
  const skipped = all.filter((r) => r.choice && chosen(r.choice) === 'skip');
  // A court question with one suggested court: the suggestion.
  const suggestions = Object.fromEntries(
    unanswered.flatMap((r) => {
      const courts = r.choice!.options.filter((o) => o.value.startsWith('court:'));
      return courts.length === 1 ? [[r.choice!.key, courts[0]!.value]] : [];
    }),
  );

  const confirm = useMutation({
    mutationFn: () => api<ImportSummary>(`/imports/${imp.id}/confirm`, { method: 'POST' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['imports'] });
    },
  });
  const cancel = useMutation({
    mutationFn: () => api<ImportSummary>(`/imports/${imp.id}/cancel`, { method: 'POST' }),
    onSuccess: async () => {
      toast.success('Import cancelled. Nothing was saved.');
      await qc.invalidateQueries({ queryKey: ['imports'] });
      onCancelled();
    },
    onError: (e) => toast.error(errorText(e, 'Could not cancel the import.')),
  });
  const problemsFile = useMutation({
    mutationFn: () =>
      downloadFile(
        `/imports/${imp.id}/problems`,
        `${imp.fileName.replace(/\.xlsx$/i, '')} - problem rows.xlsx`,
      ),
    onError: (e) => toast.error(errorText(e, 'Could not download the problem rows.')),
  });

  if (q.error) return <Alert>{errorText(q.error, 'Could not load the preview.')}</Alert>;
  if (!p) return <ListSkeleton rows={4} />;

  const c = imp.counts!;
  const leaving = problems.length + skipped.length;
  const importing = all.length - leaving;
  // What Confirm adds, as far as the answers given so far say.
  const newClients = p.clients.filter(
    (r) =>
      r.state !== 'PROBLEM' &&
      !r.existing &&
      r.sameAsRow === null &&
      (!r.choice || chosen(r.choice) === 'new'),
  ).length;
  const newCases = p.cases.filter(
    (r) => r.state !== 'PROBLEM' && (!r.choice || chosen(r.choice) !== 'skip'),
  ).length;
  const newParties = p.parties.filter((r) => r.state !== 'PROBLEM').length;

  const tabs = [
    { key: 'choices', label: 'Needs a choice', rows: asking, count: unanswered.length },
    { key: 'clients', label: 'Clients', rows: all.filter((r) => r.sheet === 'clients') },
    { key: 'cases', label: 'Cases', rows: all.filter((r) => r.sheet === 'cases') },
    { key: 'parties', label: 'Parties', rows: all.filter((r) => r.sheet === 'parties') },
    { key: 'problems', label: 'Left out', rows: problems },
  ].filter((t) => t.rows.length);
  const first = asking.length
    ? 'choices'
    : (tabs.find((t) => t.key !== 'problems')?.key ?? 'problems');

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={`Check before importing: ${imp.fileName}`}
        description="Nothing is saved until you confirm. Each row shows what it will become."
      />
      <dl className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-4">
        {(
          [
            ['Clients', c.clients],
            ['Cases', c.cases],
            ['Parties', c.parties],
          ] as const
        ).map(([label, s]) => (
          <div key={label} className="bg-card px-5 py-3">
            <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
            <dd className="font-display text-xl font-semibold text-evergreen tabular-nums">
              {s.rows.toLocaleString('en-NG')}
            </dd>
            <dd className="text-[0.75rem] text-muted-foreground">
              {[
                s.new ? `${s.new} new` : '',
                s.existing ? `${s.existing} already in Gaskiya` : '',
                s.choices ? `${s.choices} to choose` : '',
                s.problems ? `${s.problems} left out` : '',
              ]
                .filter(Boolean)
                .join(' · ') || 'none'}
            </dd>
          </div>
        ))}
        <div className="bg-card px-5 py-3">
          <dt className="text-[0.8125rem] text-muted-foreground">Next hearings</dt>
          <dd className="font-display text-xl font-semibold text-evergreen tabular-nums">
            {c.hearings.toLocaleString('en-NG')}
          </dd>
        </div>
      </dl>

      <div className="px-5 pt-2 pb-4 sm:px-6">
        <Tabs defaultValue={first}>
          <TabsList aria-label="Rows">
            {tabs.map((t) => (
              <TabsTrigger key={t.key} value={t.key}>
                {t.label}
                <Badge
                  tone={
                    t.key === 'choices' && t.count
                      ? 'warning'
                      : t.key === 'problems'
                        ? 'danger'
                        : 'neutral'
                  }
                >
                  {(t.count ?? t.rows.length).toLocaleString('en-NG')}
                </Badge>
              </TabsTrigger>
            ))}
          </TabsList>
          {tabs.map((t) => (
            <TabsContent key={t.key} value={t.key}>
              {t.key === 'choices' ? (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">
                    {unanswered.length
                      ? `${plural(unanswered.length, 'row needs', 'rows need')} an answer before you confirm.`
                      : 'Every question has an answer. You can still change them.'}
                  </p>
                  {Object.keys(suggestions).length ? (
                    <Button size="sm" variant="outline" onClick={() => answer(suggestions)}>
                      Use the suggested court ({Object.keys(suggestions).length})
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {t.key === 'problems' ? (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">
                    These rows are left out. Download them, fix them in Excel and import that file.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={problemsFile.isPending}
                    onClick={() => problemsFile.mutate()}
                  >
                    <Download aria-hidden />
                    Download problem rows
                  </Button>
                </div>
              ) : null}
              <RowList
                rows={t.rows}
                showSheet={t.key === 'choices' || t.key === 'problems'}
                chosen={chosen}
                onAnswer={(key, value) => answer({ [key]: value })}
              />
            </TabsContent>
          ))}
        </Tabs>
      </div>

      <div className="flex flex-col gap-3 border-t border-border bg-muted/30 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="text-sm text-muted-foreground">
          {leaving
            ? `${plural(leaving, 'row')} will be left out. `
            : 'Every row will be imported. '}
          You can undo the import for 7 days.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <ConfirmDialog
            trigger={
              <Button variant="ghost" disabled={cancel.isPending}>
                Cancel import
              </Button>
            }
            title="Cancel this import?"
            description="The file and its checked rows are deleted. Nothing is saved."
            confirmLabel="Cancel import"
            destructive
            onConfirm={() => cancel.mutateAsync()}
          />
          <ConfirmDialog
            trigger={
              <Button disabled={unanswered.length > 0 || importing === 0}>
                {unanswered.length
                  ? `Answer ${plural(unanswered.length, 'question')} first`
                  : leaving
                    ? `Import ${plural(importing, 'row')}, leave out ${leaving}`
                    : `Import ${plural(importing, 'row')}`}
              </Button>
            }
            title="Import these rows?"
            description={`Gaskiya adds ${listCounts([
              [newClients, 'client'],
              [newCases, 'case'],
              [newParties, 'party', 'parties'],
            ])} in one go, checking every row again first. If anything changed since this preview, nothing is saved and you’ll be told why.`}
            confirmLabel="Import"
            pendingLabel="Starting…"
            onConfirm={() => confirm.mutateAsync()}
          >
            {leaving ? (
              <p className="text-sm text-muted-foreground">
                Left out: {plural(leaving, 'row')} (
                {listCounts([
                  [problems.filter((r) => r.sheet === 'clients').length, 'client'],
                  [problems.filter((r) => r.sheet === 'cases').length + skipped.length, 'case'],
                  [problems.filter((r) => r.sheet === 'parties').length, 'party', 'parties'],
                ])}
                ).
              </p>
            ) : null}
            <p className="text-sm text-muted-foreground">
              Cases without someone in “Assigned to” are assigned to you.
            </p>
          </ConfirmDialog>
        </div>
      </div>
    </Card>
  );
}

function RowList({
  rows,
  showSheet,
  chosen,
  onAnswer,
}: {
  rows: AnyRow[];
  showSheet: boolean;
  chosen: (c: ImportChoice) => string | null;
  onAnswer: (key: string, value: string) => void;
}) {
  const [page, setPage] = useState(1);
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border">
        {shown.map((r) => (
          <li key={`${r.sheet}-${r.row}`} className="space-y-2 px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <div className="min-w-0">
                <p className="text-[0.75rem] text-muted-foreground">
                  {showSheet ? `${SHEET_NAME[r.sheet]} sheet, ` : ''}row {r.row}
                </p>
                <p className="font-medium break-words">{title(r)}</p>
                <Details row={r} />
              </div>
              <StateBadge row={r} answered={r.choice ? chosen(r.choice) : null} />
            </div>
            {r.problems.length ? (
              <ul className="space-y-1">
                {r.problems.map((m) => (
                  <li key={m} className="flex gap-1.5 text-sm text-destructive">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{m}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {r.warnings.length ? (
              <ul className="space-y-1">
                {r.warnings.map((m) => (
                  <li key={m} className="flex gap-1.5 text-sm text-muted-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{m}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {r.choice && r.state !== 'PROBLEM' ? (
              <label className="block max-w-xl space-y-1">
                <span className="text-sm font-medium">{r.choice.question}</span>
                <Select
                  value={chosen(r.choice) ?? ''}
                  aria-invalid={chosen(r.choice) === null}
                  onChange={(e) => onAnswer(r.choice!.key, e.target.value)}
                >
                  {chosen(r.choice) === null ? (
                    <option value="" disabled>
                      Choose…
                    </option>
                  ) : null}
                  {r.choice.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
          </li>
        ))}
      </ul>
      {rows.length > PAGE ? (
        <Pager page={page} hasMore={page * PAGE < rows.length} onPage={setPage} />
      ) : null}
    </div>
  );
}

function title(r: AnyRow): string {
  if (r.sheet === 'cases') return r.title || '(no title)';
  return r.name || '(no name)';
}

function Details({ row: r }: { row: AnyRow }) {
  const lines: string[] = [];
  if (r.sheet === 'clients') {
    lines.push([r.type, r.phone, r.email].filter(Boolean).join(' · '));
    if (r.existing) lines.push(`Matches your client ${r.existing.name}: cases are added to them`);
    if (r.sameAsRow !== null) lines.push(`Same client as row ${r.sameAsRow}: added once`);
  } else if (r.sheet === 'cases') {
    lines.push(
      [r.suitNumber, `Client: ${r.clientName}`, r.caseType, r.status].filter(Boolean).join(' · '),
    );
    if (r.court) lines.push([r.court, r.judge].filter(Boolean).join(' · '));
    if (r.hearing) lines.push(`Next hearing: ${r.hearing}`);
    if (r.assignedTo.length) lines.push(`Assigned to: ${r.assignedTo.join(', ')}`);
    if (r.parties) lines.push(plural(r.parties, 'party', 'parties'));
  } else {
    lines.push([r.role, `Case: ${r.case}`].filter(Boolean).join(' · '));
  }
  return (
    <>
      {lines.filter(Boolean).map((l) => (
        <p key={l} className="text-sm break-words text-muted-foreground">
          {l}
        </p>
      ))}
    </>
  );
}

const STATE: Record<ImportRowState, [string, BadgeTone]> = {
  NEW: ['New', 'success'],
  EXISTING: ['Already in Gaskiya', 'info'],
  CHOICE: ['Needs a choice', 'warning'],
  PROBLEM: ['Left out', 'danger'],
};

function StateBadge({ row, answered }: { row: AnyRow; answered: string | null }) {
  if (row.choice && row.state !== 'PROBLEM') {
    if (answered === null) return <Badge tone="warning">Needs a choice</Badge>;
    if (answered === 'skip') return <Badge tone="danger">Left out</Badge>;
    if (answered.startsWith('existing:')) return <Badge tone="info">Already in Gaskiya</Badge>;
    return <Badge tone="success">New</Badge>;
  }
  if (row.sheet === 'clients' && row.sameAsRow !== null)
    return <Badge tone="neutral">Repeated</Badge>;
  const [label, tone] = STATE[row.state];
  return <Badge tone={tone}>{label}</Badge>;
}
