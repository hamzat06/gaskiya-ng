import type { DefaultJobOptions } from 'bullmq';

export const QUEUES = {
  system: 'system',
  trash: 'trash',
  reminders: 'reminders',
  documents: 'documents',
  billing: 'billing',
  backups: 'backups',
  firms: 'firms',
  invoices: 'invoices',
  metrics: 'metrics',
  imports: 'imports',
  exports: 'exports',
  storage: 'storage',
} as const;

/** Every job retries with backoff and must be idempotent (CLAUDE.md "Jobs"). */
export const DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};
