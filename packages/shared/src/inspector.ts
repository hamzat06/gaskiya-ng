import { z } from 'zod';

export const InspectorEntryType = z.enum([
  'REQUEST',
  'QUERY',
  'JOB',
  'NOTIFICATION',
  'PAYMENT',
  'EXCEPTION',
]);
export type InspectorEntryType = z.infer<typeof InspectorEntryType>;

export const InspectorEntry = z.object({
  id: z.string(),
  type: InspectorEntryType,
  batchId: z.string().nullable(),
  firmId: z.string().nullable(),
  userId: z.string().nullable(),
  summary: z.string(),
  status: z.string().nullable(),
  durationMs: z.number().nullable(),
  content: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type InspectorEntry = z.infer<typeof InspectorEntry>;

export const InspectorListQuery = z.object({
  type: InspectorEntryType.optional(),
  batchId: z.string().max(100).optional(),
  /** Cursor: entries created before this entry id (UUIDv7, so time-ordered). */
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type InspectorListQuery = z.infer<typeof InspectorListQuery>;

export const InspectorListResponse = z.object({
  entries: z.array(InspectorEntry),
  counts: z.record(InspectorEntryType, z.number()),
});
export type InspectorListResponse = z.infer<typeof InspectorListResponse>;
