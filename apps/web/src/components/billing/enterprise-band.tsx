'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CONTACT_EMAIL,
  EnterpriseEnquiryBody,
  type EnterpriseEnquiryResponse,
  FIRM_SIZE_LABEL,
  FIRM_SIZES,
} from '@gaskiya/shared';
import { Check, CheckCircle2 } from 'lucide-react';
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

/** Only what is already promised for Enterprise (SPEC plan table): nothing new. */
const LINES = [
  'More than 30 people',
  'Unlimited document storage',
  'Everything in Pro',
  'Onboarding and a support agreement',
];

export interface EnquiryPrefill {
  name: string;
  email: string;
  firmName: string;
}

/**
 * The Enterprise plan under the four plan cards: an evergreen band with a "Talk to us" form.
 * On the pricing table anyone can send it; on Settings → Billing it goes as the firm's Admin.
 */
export function EnterpriseBand({
  headingLevel = 2,
  prefill,
}: {
  headingLevel?: 2 | 3;
  /** Settings → Billing: the Admin's details, and the enquiry is sent as the firm. */
  prefill?: EnquiryPrefill;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-labelledby="enterprise-heading"
      className="relative overflow-hidden rounded-xl bg-evergreen text-ivory"
    >
      <div aria-hidden className="h-1 bg-champagne" />
      <div className="grid gap-6 p-6 sm:p-8 lg:grid-cols-[1fr_auto_auto] lg:items-center lg:gap-10">
        <div>
          <p className="text-xs font-semibold tracking-[0.12em] text-champagne uppercase">
            For larger firms
          </p>
          <H id="enterprise-heading" className="mt-1 font-display text-2xl font-semibold">
            Enterprise
          </H>
          <p className="mt-2 max-w-md text-ivory/85">
            Priced for your firm. Tell us about your firm and we’ll put a plan together with you.
          </p>
        </div>
        <ul className="grid gap-2.5 text-sm sm:grid-cols-2 lg:grid-cols-1">
          {LINES.map((line) => (
            <li key={line} className="flex gap-2.5">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-champagne" />
              {line}
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2 lg:items-end">
          <Button
            onClick={() => setOpen(true)}
            className="bg-champagne text-evergreen hover:bg-[#d6b273]"
            size="lg"
          >
            Talk to us
          </Button>
          <p className="text-sm text-ivory/80">
            or email{' '}
            <a
              href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Gaskiya Enterprise')}`}
              className="font-medium text-ivory underline underline-offset-4"
            >
              {CONTACT_EMAIL}
            </a>
          </p>
        </div>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        {open ? <EnquiryDialog prefill={prefill} onClose={() => setOpen(false)} /> : null}
      </Dialog>
    </section>
  );
}

type Values = z.input<typeof EnterpriseEnquiryBody>;

function EnquiryDialog({ prefill, onClose }: { prefill?: EnquiryPrefill; onClose: () => void }) {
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
