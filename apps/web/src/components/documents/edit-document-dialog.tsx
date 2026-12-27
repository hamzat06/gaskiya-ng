'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CaseDocument,
  DOCUMENT_TYPE_LABEL,
  DocumentType,
  UpdateDocumentBody,
} from '@gaskiya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

/** "Brief.final.pdf" → ["Brief.final", ".pdf"]. The API keeps the extension, so only the stem is edited. */
function split(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

interface Values {
  fileName: string;
  docType: DocumentType;
}

/** Rename a document or change its type. Shown to the uploader and Admins (the API checks too). */
export function EditDocumentDialog({
  doc,
  trigger,
}: {
  doc: CaseDocument;
  trigger: React.ReactNode;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [stem, ext] = split(doc.fileName);
  const form = useForm<Values>({
    resolver: zodResolver(UpdateDocumentBody) as never,
    defaultValues: { fileName: stem, docType: doc.docType },
  });
  const { register, handleSubmit, setError, formState, reset } = form;

  const submit = handleSubmit(async (values) => {
    setFormError('');
    const body: UpdateDocumentBody = {};
    if (values.fileName.trim() !== stem) body.fileName = values.fileName.trim();
    if (values.docType !== doc.docType) body.docType = values.docType;
    if (!body.fileName && !body.docType) return setOpen(false);
    try {
      await api<CaseDocument>(`/documents/${doc.id}`, { method: 'PATCH', body });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['documents', doc.caseId] }),
        qc.invalidateQueries({ queryKey: ['search'] }),
      ]);
      toast.success('Document updated');
      setOpen(false);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) reset({ fileName: stem, docType: doc.docType });
        else setFormError('');
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader title="Edit document" description={doc.fileName} />
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            {formError ? <Alert>{formError}</Alert> : null}
            <Field
              id="doc-name"
              label="Name"
              hint={ext ? `The file type stays ${ext}.` : undefined}
              error={formState.errors.fileName?.message}
            >
              <Input
                id="doc-name"
                autoComplete="off"
                aria-invalid={!!formState.errors.fileName}
                placeholder="Enter a name"
                {...register('fileName')}
              />
            </Field>
            <Field id="doc-type" label="Document type" error={formState.errors.docType?.message}>
              <Select id="doc-type" {...register('docType')}>
                {DocumentType.options.map((t) => (
                  <option key={t} value={t}>
                    {DOCUMENT_TYPE_LABEL[t]}
                  </option>
                ))}
              </Select>
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button type="submit" disabled={formState.isSubmitting}>
              {formState.isSubmitting ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
