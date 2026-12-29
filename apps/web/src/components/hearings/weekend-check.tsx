'use client';
import { isWeekendDateKey, publicHolidayName } from '@gaskiya/shared';
import { CalendarX } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

/**
 * "Courts don't usually sit on weekends. Keep this date?" before saving a hearing on a Saturday or
 * Sunday (Lagos), and "This date is a public holiday. Keep it?" on a fixed-date public holiday
 * (29 Dec 2026). A warning only: Keep saves it as it is; the API never refuses these dates.
 */
export function useWeekendCheck() {
  const [asking, setAsking] = useState<string | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  return {
    /** True when the save should wait for an answer. */
    needsAnswer(date: string | undefined | null) {
      if (!date || !(isWeekendDateKey(date) || publicHolidayName(date)) || kept === date) {
        setAsking(null);
        return false;
      }
      setAsking(date);
      return true;
    },
    reset() {
      setAsking(null);
      setKept(null);
    },
    prompt(onKeep: () => void, onChange: () => void) {
      if (!asking) return null;
      return (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-warning-fg/25 bg-warning-bg px-3 py-3 text-sm text-warning-fg sm:flex-row sm:items-center"
        >
          <p className="flex flex-1 items-start gap-2">
            <CalendarX aria-hidden className="mt-0.5 size-4 shrink-0" />
            {publicHolidayName(asking)
              ? 'This date is a public holiday. Keep it?'
              : 'Courts don’t usually sit on weekends. Keep this date?'}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAsking(null);
                onChange();
              }}
            >
              Change
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setKept(asking);
                setAsking(null);
                // After the state update, so the save sees the kept date.
                setTimeout(onKeep, 0);
              }}
            >
              Keep
            </Button>
          </div>
        </div>
      );
    },
  };
}
