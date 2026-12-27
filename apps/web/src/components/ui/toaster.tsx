'use client';
import { Toaster as Sonner } from 'sonner';

/** Small confirmations ("Case saved"). Errors that need action stay on the page instead. */
export function Toaster() {
  return (
    <Sonner
      position="top-right"
      closeButton
      toastOptions={{
        classNames: {
          toast:
            '!rounded-xl !border !border-border !bg-card !text-foreground !shadow-pop !font-sans',
          description: '!text-muted-foreground',
          success: '[&_[data-icon]]:!text-emerald-strong',
          error: '[&_[data-icon]]:!text-destructive',
        },
      }}
    />
  );
}

export { toast } from 'sonner';
