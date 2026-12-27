'use client';
import { useReadOnly } from './firm-context';

/**
 * Disables every field and button inside while the firm is read-only (subscription ended),
 * without changing the layout. For whole forms; single add/edit buttons are hidden instead.
 */
export function WriteArea({ children }: { children: React.ReactNode }) {
  const readOnly = useReadOnly();
  return (
    <fieldset disabled={readOnly} className="contents">
      {children}
    </fieldset>
  );
}
