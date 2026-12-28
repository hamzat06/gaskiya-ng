'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { type CaseNote, type CaseNotesResponse, formatDateTime, NoteBody } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NotebookPen, Pencil, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { errorText } from '@/components/cases/data';
import { useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ListSkeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type Values = z.input<typeof NoteBody>;

/** Internal notes on a case, newest first. Authors can edit their own for 24 hours. */
export function CaseNotes({ caseId }: { caseId: string }) {
  const readOnly = useReadOnly();
  const q = useQuery({
    queryKey: ['notes', caseId],
    queryFn: () => api<CaseNotesResponse>(`/cases/${caseId}/notes`),
  });
  return (
    <section aria-labelledby="notes-heading">
      <Card className="overflow-hidden">
        <CardHeader
          id="notes-heading"
          title="Notes"
          description="Only people who can see this case can read its notes."
        />
        {readOnly ? null : <Composer caseId={caseId} />}
        {q.error ? (
          <div className="p-5">
            <Alert>{errorText(q.error, 'Could not load notes.')}</Alert>
          </div>
        ) : null}
        {q.isLoading ? (
          <div className="p-5">
            <ListSkeleton rows={2} />
          </div>
        ) : null}
        {q.data && !q.data.notes.length ? (
          <p className="flex items-center gap-2 px-5 py-6 text-sm text-muted-foreground sm:px-6">
            <NotebookPen className="size-4" aria-hidden /> No notes yet. Outcomes you record add one
            here too.
          </p>
        ) : null}
        {q.data?.notes.length ? (
          <ul aria-label="Case notes" className="divide-y divide-border">
            {q.data.notes.map((n) => (
              <NoteItem key={n.id} n={n} />
            ))}
          </ul>
        ) : null}
      </Card>
    </section>
  );
}

function Composer({ caseId }: { caseId: string }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, reset, setError, formState, watch } = useForm<Values>({
    resolver: zodResolver(NoteBody),
    defaultValues: { body: '' },
  });
  const typed = (watch('body') ?? '').trim().length > 0;
  const submit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api(`/cases/${caseId}/notes`, { body: values });
      reset({ body: '' });
      await qc.invalidateQueries({ queryKey: ['notes', caseId] });
      toast.success('Note added');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-2 border-b border-border px-5 py-4 sm:px-6"
    >
      {formError ? <Alert>{formError}</Alert> : null}
      <label htmlFor="new-note" className="sr-only">
        New note
      </label>
      <Textarea
        id="new-note"
        rows={2}
        placeholder="Add a note for the team: a call, a filing, what to prepare…"
        aria-invalid={!!formState.errors.body}
        aria-describedby={formState.errors.body ? 'new-note-error' : undefined}
        {...register('body')}
      />
      {formState.errors.body ? (
        <p id="new-note-error" className="text-sm text-destructive">
          {formState.errors.body.message}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={!typed || formState.isSubmitting}>
          {formState.isSubmitting ? 'Adding…' : 'Add note'}
        </Button>
      </div>
    </form>
  );
}

function NoteItem({ n }: { n: CaseNote }) {
  const [editing, setEditing] = useState(false);
  return (
    <li className="flex gap-3 px-5 py-4 sm:px-6">
      {n.isSystem ? (
        <span
          aria-hidden
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-evergreen text-champagne"
        >
          <Sparkles className="size-4" />
        </span>
      ) : (
        <Avatar name={n.authorName} size="sm" />
      )}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[0.8125rem]">
          <span className="font-semibold text-foreground">
            {/* Outcome notes are linked to their hearing; others (a cancellation) are not. */}
            {n.isSystem ? (n.hearingId ? 'Hearing outcome' : 'Hearing update') : n.authorName}
          </span>
          <span className="text-muted-foreground">
            {formatDateTime(n.createdAt)}
            {n.isSystem ? ` · ${n.hearingId ? 'recorded by' : 'by'} ${n.authorName}` : ''}
            {n.editedAt ? ' · Edited' : ''}
          </span>
        </p>
        {editing ? (
          <EditNote n={n} onDone={() => setEditing(false)} />
        ) : (
          <>
            <p className="mt-1 text-sm whitespace-pre-wrap text-foreground wrap-break-word">
              {n.body}
            </p>
            {n.canEdit ? (
              <Button
                size="sm"
                variant="link"
                className="mt-1"
                onClick={() => setEditing(true)}
                aria-label={`Edit your note from ${formatDateTime(n.createdAt)}`}
              >
                <Pencil aria-hidden /> Edit
              </Button>
            ) : null}
          </>
        )}
      </div>
    </li>
  );
}

function EditNote({ n, onDone }: { n: CaseNote; onDone: () => void }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(NoteBody),
    defaultValues: { body: n.body },
  });
  const submit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api(`/notes/${n.id}`, { method: 'PUT', body: values });
      await qc.invalidateQueries({ queryKey: ['notes', n.caseId] });
      toast.success('Note saved');
      onDone();
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <form onSubmit={submit} noValidate className="mt-2 space-y-2">
      {formError ? <Alert>{formError}</Alert> : null}
      <label htmlFor={`edit-${n.id}`} className="sr-only">
        Edit note
      </label>
      <Textarea
        id={`edit-${n.id}`}
        rows={3}
        aria-invalid={!!formState.errors.body}
        {...register('body')}
      />
      {formState.errors.body ? (
        <p className="text-sm text-destructive">{formState.errors.body.message}</p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={formState.isSubmitting}>
          {formState.isSubmitting ? 'Saving…' : 'Save'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
