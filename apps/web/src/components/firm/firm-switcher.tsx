'use client';
import type { AuthResult, MyFirm } from '@gaskiya/shared';
import { useState } from 'react';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';

const ROLE = { ADMIN: 'Admin', LAWYER: 'Lawyer', STAFF: 'Staff' } as const;

/** Shows the current firm; lists the person's other firms when they have more than one. */
export function FirmSwitcher({ firms, currentFirmId }: { firms: MyFirm[]; currentFirmId: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const current = firms.find((f) => f.firmId === currentFirmId);
  const others = firms.filter((f) => f.firmId !== currentFirmId);

  const pick = async (firmId: string) => {
    setError('');
    setBusy(true);
    try {
      goAfterAuth(await api<AuthResult>('/auth/switch-firm', { body: { firmId } }));
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError ? err.message : 'Could not switch firm. Try again.');
    }
  };

  const label = (
    <span className="min-w-0">
      <span className="block truncate font-medium text-ivory">{current?.name ?? 'Your firm'}</span>
      {current ? <span className="block text-xs text-ivory/75">{ROLE[current.role]}</span> : null}
    </span>
  );

  if (others.length === 0) return <div className="rounded-md bg-white/5 px-3 py-2">{label}</div>;

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="firm-switcher-list"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 rounded-md bg-white/5 px-3 py-2 text-left hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne"
      >
        {label}
        <span className="shrink-0 text-xs text-ivory/75">{open ? 'Close' : 'Switch'}</span>
      </button>
      {open ? (
        <ul id="firm-switcher-list" className="mt-1 space-y-1">
          {others.map((f) => (
            <li key={f.firmId}>
              <button
                type="button"
                disabled={busy}
                onClick={() => pick(f.firmId)}
                className="flex min-h-11 w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm text-ivory hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne disabled:opacity-60"
              >
                <span className="truncate">{f.name}</span>
                <span className="text-xs text-ivory/75">{ROLE[f.role]}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-ivory">
          {error}
        </p>
      ) : null}
    </div>
  );
}
