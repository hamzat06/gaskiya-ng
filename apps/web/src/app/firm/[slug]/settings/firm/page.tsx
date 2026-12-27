'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  BRAND_COLOUR,
  type FirmProfile,
  LOGO_ACCEPT,
  MAX_LOGO_BYTES,
  UpdateFirmBody,
} from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { WriteArea } from '@/components/firm/write-area';
import { FirmTile } from '@/components/firm/firm-tile';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api, ApiError, uploadForm } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { cn } from '@/lib/utils';

type Values = z.input<typeof UpdateFirmBody>;

/** A few strong colours that read well behind white or evergreen text. */
const PRESETS = [
  { hex: '#012821', name: 'Evergreen' },
  { hex: '#047857', name: 'Emerald' },
  { hex: '#1E3A8A', name: 'Navy' },
  { hex: '#7F1D1D', name: 'Maroon' },
  { hex: '#5B21B6', name: 'Purple' },
  { hex: '#C8A05A', name: 'Gold' },
];

/** Settings → Firm (SPEC: Admins only; the API enforces it). */
export default function FirmSettingsPage() {
  const { firm } = useFirm();
  const router = useRouter();
  const isAdmin = firm.membership.role === 'ADMIN';
  useEffect(() => {
    if (!isAdmin) router.replace('/settings/account');
  }, [isAdmin, router]);
  const q = useQuery({
    queryKey: ['firm', 'profile'],
    queryFn: () => api<FirmProfile>('/firm'),
    enabled: isAdmin,
  });
  if (!isAdmin) return null;
  if (q.error) return <Alert>{errorText(q.error, 'Could not load firm settings.')}</Alert>;
  if (!q.data) return <ListSkeleton rows={4} />;
  return (
    <WriteArea>
      <div className="space-y-6">
        <BrandCard profile={q.data} />
        <DetailsForm profile={q.data} />
        <RequireTwoStepCard />
      </div>
    </WriteArea>
  );
}

/** Admins can make two-step login compulsory for every member (SPEC "Two-step login"). */
function RequireTwoStepCard() {
  const { firm, me } = useFirm();
  const refresh = useRefreshFirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const on = firm.requireTwoStep;
  const set = async (required: boolean) => {
    setBusy(true);
    setError('');
    try {
      await api('/firm/two-step', { method: 'PUT', body: { required } });
      await refresh();
      toast.success(
        required ? 'Two-step login is now required' : 'Two-step login is now optional',
        {
          description: required
            ? 'Members who haven’t set it up have been emailed how.'
            : undefined,
        },
      );
    } catch (err) {
      setError(errorText(err, 'Could not save. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader
        title="Two-step login for everyone"
        description={
          on
            ? `Required. Every member of ${firm.name} must use a code from their phone to log in. Anyone who hasn't set it up is asked to before they can open anything.`
            : 'Optional. Each person chooses. Requiring it means a stolen password alone can’t open your firm’s files. Members who haven’t set it up get an email explaining how.'
        }
      />
      <CardContent className="space-y-3">
        {error ? <Alert>{error}</Alert> : null}
        {!on && !me.user.twoStepEnabled ? (
          <Alert tone="info">
            Turn on two-step login for your own account first, in Settings → Your account.
          </Alert>
        ) : null}
        <Button
          variant={on ? 'outline' : 'default'}
          disabled={busy || (!on && !me.user.twoStepEnabled)}
          onClick={() => void set(!on)}
        >
          {busy ? 'Saving…' : on ? 'Make it optional' : 'Require two-step login'}
        </Button>
      </CardContent>
    </Card>
  );
}

function useRefreshFirm() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [['firm', 'profile'], ['firm', 'current'], ['me']].map((k) =>
        qc.invalidateQueries({ queryKey: k }),
      ),
    );
}

function BrandCard({ profile }: { profile: FirmProfile }) {
  const refresh = useRefreshFirm();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (file.size > MAX_LOGO_BYTES) return setError('Logos can be up to 1 MB.');
    if (!LOGO_ACCEPT.split(',').includes(file.type))
      return setError('Use a PNG, JPG or WebP image.');
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file, file.name);
      await uploadForm('/firm/logo', form);
      await refresh();
      toast.success('Logo updated');
    } catch (e) {
      setError(
        e instanceof ApiError ? (e.fields?.file?.[0] ?? e.message) : 'Upload failed. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api('/firm/logo', { method: 'DELETE' });
      await refresh();
      toast.success('Logo removed');
    } catch (e) {
      setError(errorText(e, 'Could not remove the logo.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Logo"
        description="Shown beside your firm’s name in Gaskiya, and on invoices later."
      />
      <CardContent className="space-y-4">
        {error ? <Alert>{error}</Alert> : null}
        <div className="flex flex-wrap items-center gap-4">
          <div className="rounded-xl bg-evergreen p-3">
            <FirmTile
              name={profile.name}
              logoUrl={profile.logoUrl}
              brandColour={profile.brandColour}
              size="lg"
            />
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                <ImageUp aria-hidden /> {profile.logoUrl ? 'Replace logo' : 'Upload logo'}
              </Button>
              {profile.logoUrl ? (
                <Button type="button" variant="ghost" disabled={busy} onClick={remove}>
                  <Trash2 aria-hidden /> Remove
                </Button>
              ) : null}
            </div>
            <p className="text-[0.8125rem] text-muted-foreground">
              PNG, JPG or WebP, up to 1 MB. A square image works best.
            </p>
          </div>
          <input
            ref={input}
            type="file"
            accept={LOGO_ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-label="Choose a logo image"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void upload(file);
            }}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function DetailsForm({ profile }: { profile: FirmProfile }) {
  const refresh = useRefreshFirm();
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, reset, control, watch, formState } = useForm<Values>({
    resolver: zodResolver(UpdateFirmBody),
    defaultValues: {
      name: profile.name,
      email: profile.email,
      phone: profile.phone ?? '',
      nbaNumber: profile.nbaNumber ?? '',
      address: profile.address ?? '',
      city: profile.city ?? '',
      state: profile.state ?? '',
      brandColour: profile.brandColour ?? '',
    },
  });
  const { errors, isSubmitting, isDirty } = formState;
  const submit = handleSubmit(async (values) => {
    setFormError('');
    try {
      const saved = await api<FirmProfile>('/firm', { method: 'PUT', body: values });
      await refresh();
      reset({
        name: saved.name,
        email: saved.email,
        phone: saved.phone ?? '',
        nbaNumber: saved.nbaNumber ?? '',
        address: saved.address ?? '',
        city: saved.city ?? '',
        state: saved.state ?? '',
        brandColour: saved.brandColour ?? '',
      });
      toast.success('Firm details saved');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  const host = typeof window !== 'undefined' ? window.location.host : `${profile.slug}.gaskiya.ng`;

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <Card>
        <CardHeader
          title="Brand colour"
          description="Used for your firm’s tile when there’s no logo, and on invoices later."
        />
        <CardContent>
          <Controller
            control={control}
            name="brandColour"
            render={({ field }) => (
              <BrandColourPicker
                value={field.value ?? ''}
                onChange={field.onChange}
                name={watch('name') || profile.name}
                error={errors.brandColour?.message}
              />
            )}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Firm details" />
        <CardContent className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field id="firm-name" label="Firm name" error={errors.name?.message}>
            <Input
              placeholder="Enter firm name"
              id="firm-name"
              aria-invalid={!!errors.name}
              {...register('name')}
            />
          </Field>
          <Field
            id="firm-address-web"
            label="Web address"
            hint="Your team’s bookmarks and links use this, so it doesn’t change when the name does."
          >
            <Input
              id="firm-address-web"
              value={host}
              readOnly
              disabled
              aria-describedby="firm-address-web-hint"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="firm-email" label="Firm email" error={errors.email?.message}>
              <Input
                placeholder="Enter firm email"
                id="firm-email"
                type="email"
                aria-invalid={!!errors.email}
                {...register('email')}
              />
            </Field>
            <Field id="firm-phone" label="Firm phone" optional error={errors.phone?.message}>
              <Input
                placeholder="Enter firm phone number"
                id="firm-phone"
                type="tel"
                aria-invalid={!!errors.phone}
                {...register('phone')}
              />
            </Field>
            <Field id="firm-nba" label="NBA number" optional error={errors.nbaNumber?.message}>
              <Input
                placeholder="Enter NBA number"
                id="firm-nba"
                aria-invalid={!!errors.nbaNumber}
                {...register('nbaNumber')}
              />
            </Field>
          </div>
          <Field id="firm-street" label="Address" optional error={errors.address?.message}>
            <Input
              placeholder="Enter address"
              id="firm-street"
              autoComplete="street-address"
              aria-invalid={!!errors.address}
              {...register('address')}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="firm-city" label="City" optional error={errors.city?.message}>
              <Input
                placeholder="Enter city"
                id="firm-city"
                aria-invalid={!!errors.city}
                {...register('city')}
              />
            </Field>
            <Field id="firm-state" label="State" optional error={errors.state?.message}>
              <Input
                placeholder="Enter state"
                id="firm-state"
                aria-invalid={!!errors.state}
                {...register('state')}
              />
            </Field>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={!isDirty || isSubmitting}
          onClick={() => reset()}
        >
          Undo changes
        </Button>
        <Button type="submit" disabled={!isDirty || isSubmitting}>
          {isSubmitting ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

/** Preset swatches (a radio group), a colour picker and a hex field, all kept in step. */
function BrandColourPicker({
  value,
  onChange,
  name,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  name: string;
  error?: string;
}) {
  const [hex, setHex] = useState(value);
  useEffect(() => setHex(value), [value]);
  const valid = BRAND_COLOUR.test(value);
  const current = value.toUpperCase();
  const custom = valid && !PRESETS.some((p) => p.hex === current);

  const swatch =
    'relative inline-flex size-10 cursor-pointer items-center justify-center rounded-lg ring-offset-2 ring-offset-card has-[:checked]:ring-2 has-[:checked]:ring-emerald-strong has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring';
  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Choose a colour</legend>
        <div className="flex flex-wrap items-center gap-3">
          <label
            className={cn(
              swatch,
              'border border-border-strong bg-card text-[0.6875rem] font-semibold text-muted-foreground',
            )}
            title="Gaskiya default"
          >
            <input
              type="radio"
              name="brand-colour"
              className="sr-only"
              checked={!value}
              onChange={() => onChange('')}
            />
            <span className="sr-only">None (Gaskiya default)</span>
            <span aria-hidden>None</span>
          </label>
          {PRESETS.map((p) => (
            <label key={p.hex} className={swatch} style={{ backgroundColor: p.hex }} title={p.name}>
              <input
                type="radio"
                name="brand-colour"
                className="sr-only"
                checked={current === p.hex}
                onChange={() => onChange(p.hex)}
              />
              <span className="sr-only">{p.name}</span>
            </label>
          ))}
          <label
            className={cn(swatch, 'overflow-hidden border border-border-strong')}
            title="Pick any colour"
          >
            <input
              type="color"
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              value={valid ? value : '#047857'}
              onChange={(e) => onChange(e.target.value.toUpperCase())}
              aria-label="Pick any colour"
            />
            <span
              aria-hidden
              className="size-full"
              style={{
                background: custom
                  ? value
                  : 'conic-gradient(#b91c1c, #c8a05a, #047857, #1e3a8a, #5b21b6, #b91c1c)',
              }}
            />
          </label>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-4">
        <div className="w-36 space-y-1.5">
          <label htmlFor="brand-hex" className="text-sm font-medium">
            Hex code
          </label>
          <Input
            id="brand-hex"
            value={hex}
            placeholder="#047857"
            maxLength={7}
            aria-invalid={!!error}
            aria-describedby={error ? 'brand-hex-error' : undefined}
            onChange={(e) => {
              const v = e.target.value.trim();
              setHex(v);
              if (!v) onChange('');
              else if (BRAND_COLOUR.test(v.startsWith('#') ? v : `#${v}`))
                onChange((v.startsWith('#') ? v : `#${v}`).toUpperCase());
            }}
            className="font-mono"
          />
        </div>
        <div
          className="flex items-center gap-3 rounded-xl bg-evergreen px-3 py-2"
          aria-label="Preview"
        >
          <FirmTile name={name} brandColour={valid ? value : null} />
          <span className="text-sm font-medium text-white">{name}</span>
        </div>
      </div>
      {error ? (
        <p id="brand-hex-error" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
