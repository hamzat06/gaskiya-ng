'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  EnterpriseEnquiryBody,
  type EnterpriseEnquiryResponse,
  FIRM_SIZE_LABEL,
  FIRM_SIZES,
} from '@gaskiya/shared';
import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import type { EnquiryPrefill } from './enterprise-band';

/**
 * The Enterprise "Talk to us" form. Loaded only when someone opens it, so the form code and its
 * validation stay out of the public pages' first download.
 */
export function EnquiryDialog({
  prefill,
  onClose,
}: {
  prefill?: EnquiryPrefill;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <EnquiryForm prefill={prefill} onClose={onClose} />
    </Dialog>
  );
}

type Values = z.input<typeof EnterpriseEnquiryBody>;

function EnquiryForm({ prefill, onClose }: { prefill?: EnquiryPrefill; onClose: () => void }) {
  const [formError, setFormError] = useState('');
  const [sent, setSent] = useState(false);
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(EnterpriseEnquiryBody),
    defaultValues: {
      name: prefill?.name ?? '',
      email: prefill?.email ?? '',
      firmName: prefill?.firmName ?? '',
      phone: '',
      firmSize: '31-50',
      message: '',
      website: '',
    },
  });
  const { errors, isSubmitting } = formState;

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api<EnterpriseEnquiryResponse>(
        prefill ? '/billing/enterprise-enquiry' : '/enquiries/enterprise',
        { method: 'POST', body: values },
      );
      setSent(true);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  if (sent) {
    return (
      <DialogContent>
        <DialogHeader title="Thank you" description="Your message is with the Gaskiya team." />
        <DialogBody className="space-y-3">
          <p className="flex gap-2.5">
            <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-emerald" />
            We’ll reply by email to arrange a call.
          </p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    );
  }

  return (
    <DialogContent>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogHeader
          title="Talk to us about Enterprise"
          description="Tell us a little about your firm and we’ll email you to arrange a call."
        />
        <DialogBody className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field id="enq-name" label="Your name" error={errors.name?.message}>
            <Input
              id="enq-name"
              autoComplete="name"
              aria-invalid={!!errors.name}
              {...register('name')}
            />
          </Field>
          <Field id="enq-firm" label="Firm name" error={errors.firmName?.message}>
            <Input
              id="enq-firm"
              autoComplete="organization"
              aria-invalid={!!errors.firmName}
              {...register('firmName')}
            />
          </Field>
          <Field id="enq-email" label="Work email" error={errors.email?.message}>
            <Input
              id="enq-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              aria-invalid={!!errors.email}
              {...register('email')}
            />
          </Field>
          <Field id="enq-phone" label="Phone" optional error={errors.phone?.message}>
            <Input
              id="enq-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0803 123 4567"
              aria-invalid={!!errors.phone}
              {...register('phone')}
            />
          </Field>
          <Field id="enq-size" label="How many people work at the firm?">
            <Select id="enq-size" {...register('firmSize')}>
              {FIRM_SIZES.map((s) => (
                <option key={s} value={s}>
                  {FIRM_SIZE_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="enq-message"
            label="Anything we should know?"
            optional
            hint="For example your offices, or what you use today. Please don’t include client details."
            error={errors.message?.message}
          >
            <Textarea id="enq-message" rows={3} {...register('message')} />
          </Field>
          {/* People never see this; bots fill it in, and the API quietly drops those. */}
          <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <label htmlFor="enq-website">Website</label>
            <input id="enq-website" tabIndex={-1} autoComplete="off" {...register('website')} />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Sending…' : 'Send'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
