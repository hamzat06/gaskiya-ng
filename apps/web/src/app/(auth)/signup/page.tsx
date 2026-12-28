'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AuthResult,
  PASSWORD_MIN,
  SignupFirmBody,
  SignupSoloBody,
  type SlugAvailabilityResponse,
  suggestSlug,
} from '@gaskiya/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { type UseFormReturn, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { goAfterAuth } from '@/lib/after-auth';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { BASE_DOMAIN } from '@/lib/urls';

type SoloValues = z.input<typeof SignupSoloBody>;
type FirmValues = z.input<typeof SignupFirmBody>;

const PRODUCTION_DOMAIN = BASE_DOMAIN.endsWith('.localhost') ? 'gaskiya.ng' : BASE_DOMAIN;

export default function SignupPage() {
  const [type, setType] = useState<'SOLO' | 'FIRM' | null>(null);
  // From "Create a new firm" in the app: the new firm joins the account they already have.
  const [addingFirm, setAddingFirm] = useState(false);
  useEffect(() => {
    setAddingFirm(new URLSearchParams(window.location.search).has('add-firm'));
  }, []);
  const addFirmNote = addingFirm ? (
    <Alert tone="info" className="mb-5">
      Use the email and password you already log in with. The new firm is added to your account, and
      you stay in your other firms. Switch between them from the firm menu.
    </Alert>
  ) : null;

  if (!type) {
    return (
      <AuthCard
        title="Start your free trial"
        subtitle="14 days with everything unlocked. No card needed."
        footer={
          <>
            Already have an account?{' '}
            <Link href="/login" className="font-medium text-emerald-strong hover:underline">
              Log in
            </Link>
          </>
        }
      >
        {addFirmNote}
        <p className="mb-3 text-sm font-medium">Who is Gaskiya for?</p>
        <div className="grid gap-3">
          <ChoiceButton
            title="Just me"
            body="I practise on my own."
            onClick={() => setType('SOLO')}
          />
          <ChoiceButton
            title="My firm"
            body="I'm setting it up for a team."
            onClick={() => setType('FIRM')}
          />
        </div>
      </AuthCard>
    );
  }

  return type === 'SOLO' ? (
    <SoloForm onBack={() => setType(null)} />
  ) : (
    <FirmForm onBack={() => setType(null)} />
  );
}

function ChoiceButton({
  title,
  body,
  onClick,
}: {
  title: string;
  body: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-16 rounded-md border bg-white px-4 py-3 text-left hover:border-emerald-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="block font-semibold">{title}</span>
      <span className="block text-sm text-muted-foreground">{body}</span>
    </button>
  );
}

/** Debounced live check of the firm's web address. */
function useSlugCheck(slug: string) {
  const [state, setState] = useState<SlugAvailabilityResponse | null>(null);
  useEffect(() => {
    if (!slug) return setState(null);
    const t = setTimeout(async () => {
      try {
        setState(
          await api<SlugAvailabilityResponse>(
            `/auth/slug-available?slug=${encodeURIComponent(slug)}`,
            { noRefresh: true },
          ),
        );
      } catch {
        setState(null);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [slug]);
  return state?.slug === slug ? state : null;
}

function SlugField({ form }: { form: UseFormReturn<SoloValues> | UseFormReturn<FirmValues> }) {
  const f = form as UseFormReturn<SoloValues>;
  const slug = f.watch('slug') ?? '';
  const check = useSlugCheck(slug);
  const error = f.formState.errors.slug?.message;
  const hint = !slug ? (
    'Lower-case letters, numbers and hyphens. 3 to 30 characters.'
  ) : check?.available ? (
    <span className="text-emerald-strong">
      Available: {slug}.{PRODUCTION_DOMAIN}
    </span>
  ) : check ? (
    <span className="text-destructive">Not available: {check.message}</span>
  ) : (
    `${slug}.${PRODUCTION_DOMAIN}`
  );
  return (
    <Field id="slug" label="Web address" hint={hint} error={error}>
      <div className="flex items-stretch">
        <Input
          placeholder="Enter web address"
          id="slug"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="rounded-r-none"
          aria-invalid={!!error}
          aria-describedby="slug-hint"
          {...f.register('slug', { onChange: () => slugTouched.set(f, true) })}
        />
        <span className="flex items-center rounded-r-md border border-l-0 bg-muted px-3 text-sm text-muted-foreground">
          .{PRODUCTION_DOMAIN}
        </span>
      </div>
    </Field>
  );
}

/** Tracks whether the person has edited a prefilled field, so we stop overwriting it. */
const slugTouched = new WeakMap<object, boolean>();

function useSubmit<T extends SoloValues | FirmValues>(form: UseFormReturn<T>) {
  const [formError, setFormError] = useState('');
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError('');
    try {
      const result = await api<AuthResult>('/auth/signup', { body: values, noRefresh: true });
      goAfterAuth(result, { email: values.email });
    } catch (err) {
      setFormError(applyApiError(err, form.setError));
    }
  });
  return { formError, onSubmit };
}

function SoloForm({ onBack }: { onBack: () => void }) {
  const form = useForm<SoloValues>({
    resolver: zodResolver(SignupSoloBody),
    defaultValues: {
      type: 'SOLO',
      fullName: '',
      email: '',
      password: '',
      firmName: '',
      slug: '',
      firmEmail: '',
    },
  });
  const { register, watch, setValue, formState } = form;
  const { errors, isSubmitting } = formState;
  const { formError, onSubmit } = useSubmit(form);
  const edited = useRef({ firmName: false, firmEmail: false });

  // Firm details follow the person's own details until they edit them.
  const fullName = watch('fullName');
  const emailValue = watch('email');
  useEffect(() => {
    if (!edited.current.firmName) setValue('firmName', fullName ?? '');
  }, [fullName, setValue]);
  // The web address follows the practice name (itself your name until you change it), until edited.
  const practiceName = watch('firmName');
  useEffect(() => {
    if (!slugTouched.get(form)) setValue('slug', suggestSlug(practiceName ?? ''));
  }, [practiceName, setValue, form]);
  useEffect(() => {
    if (!edited.current.firmEmail) setValue('firmEmail', emailValue ?? '');
  }, [emailValue, setValue]);

  return (
    <AuthCard title="Just me" subtitle="Your practice gets its own web address.">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}
        <Field id="fullName" label="Full name" error={errors.fullName?.message}>
          <Input
            placeholder="Enter your full name"
            id="fullName"
            autoComplete="name"
            aria-invalid={!!errors.fullName}
            {...register('fullName')}
          />
        </Field>
        <Field id="email" label="Email" error={errors.email?.message}>
          <Input
            placeholder="Enter your email"
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            aria-invalid={!!errors.email}
            {...register('email')}
          />
        </Field>
        <Field
          id="password"
          label="Password"
          hint={`At least ${PASSWORD_MIN} characters. A short sentence works well.`}
          error={errors.password?.message}
        >
          <PasswordInput
            placeholder="Create a password"
            id="password"
            autoComplete="new-password"
            aria-invalid={!!errors.password}
            {...register('password')}
          />
        </Field>

        <fieldset className="space-y-4 rounded-md border p-4">
          <legend className="px-1 text-sm font-semibold">Your practice</legend>
          <p className="text-sm text-muted-foreground">
            Filled in from your details. Change anything you like.
          </p>
          <Field id="firmName" label="Practice name" error={errors.firmName?.message}>
            <Input
              placeholder="Enter practice name"
              id="firmName"
              aria-invalid={!!errors.firmName}
              {...register('firmName', { onChange: () => (edited.current.firmName = true) })}
            />
          </Field>
          <SlugField form={form} />
          <Field id="firmEmail" label="Practice email" error={errors.firmEmail?.message}>
            <Input
              placeholder="Enter practice email"
              id="firmEmail"
              type="email"
              inputMode="email"
              aria-invalid={!!errors.firmEmail}
              {...register('firmEmail', { onChange: () => (edited.current.firmEmail = true) })}
            />
          </Field>
        </fieldset>

        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Creating your account…' : 'Create account'}
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={onBack}>
          Back
        </Button>
      </form>
    </AuthCard>
  );
}

function FirmForm({ onBack }: { onBack: () => void }) {
  const form = useForm<FirmValues>({
    resolver: zodResolver(SignupFirmBody),
    defaultValues: {
      type: 'FIRM',
      firmName: '',
      slug: '',
      firmEmail: '',
      firmPhone: '',
      nbaNumber: '',
      address: '',
      city: '',
      state: '',
      fullName: '',
      email: '',
      password: '',
    },
  });
  const { register, watch, setValue, formState } = form;
  const { errors, isSubmitting } = formState;
  const { formError, onSubmit } = useSubmit(form);

  const firmName = watch('firmName');
  useEffect(() => {
    if (!slugTouched.get(form)) setValue('slug', suggestSlug(firmName ?? ''));
  }, [firmName, setValue, form]);

  return (
    <AuthCard title="My firm" subtitle="Set up your firm. You can invite colleagues next.">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}
        <fieldset className="space-y-4">
          <legend className="text-sm font-semibold">The firm</legend>
          <Field id="firmName" label="Firm name" error={errors.firmName?.message}>
            <Input
              placeholder="Enter firm name"
              id="firmName"
              autoComplete="organization"
              aria-invalid={!!errors.firmName}
              {...register('firmName')}
            />
          </Field>
          <SlugField form={form} />
          <Field id="firmEmail" label="Firm email" error={errors.firmEmail?.message}>
            <Input
              placeholder="Enter firm email"
              id="firmEmail"
              type="email"
              inputMode="email"
              aria-invalid={!!errors.firmEmail}
              {...register('firmEmail')}
            />
          </Field>
          <Field id="firmPhone" label="Firm phone" error={errors.firmPhone?.message}>
            <Input
              placeholder="Enter firm phone number"
              id="firmPhone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              aria-invalid={!!errors.firmPhone}
              {...register('firmPhone')}
            />
          </Field>
          <Field id="nbaNumber" label="NBA number" optional error={errors.nbaNumber?.message}>
            <Input placeholder="Enter NBA number" id="nbaNumber" {...register('nbaNumber')} />
          </Field>
          <Field id="address" label="Address" optional error={errors.address?.message}>
            <Input
              placeholder="Enter address"
              id="address"
              autoComplete="street-address"
              {...register('address')}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="city" label="City" optional error={errors.city?.message}>
              <Input
                placeholder="Enter city"
                id="city"
                autoComplete="address-level2"
                {...register('city')}
              />
            </Field>
            <Field id="state" label="State" optional error={errors.state?.message}>
              <Input
                placeholder="Enter state"
                id="state"
                autoComplete="address-level1"
                {...register('state')}
              />
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-4 border-t pt-4">
          <legend className="pt-4 text-sm font-semibold">You, the firm's admin</legend>
          <Field id="fullName" label="Full name" error={errors.fullName?.message}>
            <Input
              placeholder="Enter your full name"
              id="fullName"
              autoComplete="name"
              aria-invalid={!!errors.fullName}
              {...register('fullName')}
            />
          </Field>
          <Field id="email" label="Your email" error={errors.email?.message}>
            <Input
              placeholder="Enter your email"
              id="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              aria-invalid={!!errors.email}
              {...register('email')}
            />
          </Field>
          <Field
            id="password"
            label="Password"
            hint={`At least ${PASSWORD_MIN} characters. A short sentence works well.`}
            error={errors.password?.message}
          >
            <PasswordInput
              placeholder="Create a password"
              id="password"
              autoComplete="new-password"
              aria-invalid={!!errors.password}
              {...register('password')}
            />
          </Field>
        </fieldset>

        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Creating your firm…' : 'Create firm'}
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={onBack}>
          Back
        </Button>
      </form>
    </AuthCard>
  );
}
