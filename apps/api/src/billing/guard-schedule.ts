import type { JobsOptions } from 'bullmq';

/**
 * Renewal guard runs (SPEC "Founding firms", renewal guard; hardened 29 Dec 2026): inside
 * billing-daily at 00:15 Lagos and again as billing-guard at 12:15 Lagos. Each retries after 1, 5,
 * 15, 30 and 60 minutes (about 2 hours), so a short Paystack outage doesn't skip a day's guard.
 */
export const GUARD_RETRY_MINUTES = [1, 5, 15, 30, 60] as const;

/** BullMQ custom backoff type for the two guard runs. */
export const GUARD_BACKOFF = 'renewal-guard';

export const GUARD_JOB_OPTIONS: JobsOptions = {
  attempts: GUARD_RETRY_MINUTES.length + 1,
  backoff: { type: GUARD_BACKOFF },
};

/** Delay before the retry after `attemptsMade` failed attempts (1 → 1 minute … 5 → 60 minutes). */
export function guardBackoffMs(attemptsMade: number): number {
  const i = Math.min(Math.max(attemptsMade, 1), GUARD_RETRY_MINUTES.length) - 1;
  return GUARD_RETRY_MINUTES[i]! * 60_000;
}

/** The billing queue's schedules, in Lagos time. */
export const BILLING_SCHEDULES = [
  { name: 'billing-daily', pattern: '15 0 * * *' },
  { name: 'billing-guard', pattern: '15 12 * * *' },
] as const;

/** The jobs that run the renewal guard. */
export const GUARD_JOBS: readonly string[] = ['billing-daily', 'billing-guard'];

/** Failure reasons that mean the guard itself didn't finish (read back from failed jobs). */
export const GUARD_FAILED = 'Renewal guard: ';

/** A guard run that didn't finish for every firm; retried, then alerted. */
export class GuardRunFailedError extends Error {
  constructor(failed: number, extra = '') {
    super(`${GUARD_FAILED}${failed} firm(s) failed${extra}; retrying`);
  }
}

/** When a guard job was due: a scheduled job's id ends in its due time. */
export function guardDueAt(job: { id?: string; timestamp: number }): Date {
  const m = /:(\d{13})$/.exec(job.id ?? '');
  return new Date(m ? Number(m[1]) : job.timestamp);
}
