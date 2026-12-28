'use client';
import { cn } from '@/lib/utils';

/** The on/off switch itself. Pair it with a visible <label htmlFor={id}> and a hint. */
export function Switch({
  id,
  checked,
  disabled,
  describedBy,
  onChange,
}: {
  id: string;
  checked: boolean;
  disabled: boolean;
  describedBy?: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <>
      <span className="text-sm font-medium text-muted-foreground" aria-hidden>
        {checked ? 'On' : 'Off'}
      </span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'bg-emerald-strong' : 'bg-border-strong',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'inline-block size-5 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-6' : 'translate-x-1',
          )}
        />
      </button>
    </>
  );
}

/** An on/off setting in a list: a labelled switch that also says On or Off in words. */
export function SwitchRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <li className="flex items-center gap-4 px-5 py-4 sm:px-6">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-sm font-semibold">
          {label}
        </label>
        <p id={`${id}-hint`} className="text-[0.8125rem] text-muted-foreground">
          {hint}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        describedBy={`${id}-hint`}
        onChange={onChange}
      />
    </li>
  );
}
