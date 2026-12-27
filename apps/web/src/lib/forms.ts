import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from './api';

/** Puts API field errors on the form fields; returns a message for anything left over. */
export function applyApiError<T extends FieldValues>(
  err: unknown,
  setError: UseFormSetError<T>,
): string {
  if (err instanceof ApiError) {
    if (err.fields) {
      for (const [field, messages] of Object.entries(err.fields)) {
        setError(field as Path<T>, { message: messages[0] });
      }
      // The field already says it (validation, or a clash such as a taken suit number).
      if (err.code === 'VALIDATION' || err.code === 'CONFLICT') return '';
    }
    return err.message;
  }
  return 'Could not reach Gaskiya. Check your connection and try again.';
}
