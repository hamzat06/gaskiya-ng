import { z } from 'zod';
import { CasesQuery, ClientsQuery } from './cases.js';
import { HearingsQuery } from './hearings.js';
import { InvoicesQuery } from './invoices.js';

// ───────────── Excel export (SPEC "Excel import and export", decided 29 Dec 2026) ─────────────

export const ExportKind = z.enum(['CLIENTS', 'CASES', 'HEARINGS', 'INVOICES', 'EVERYTHING']);
export type ExportKind = z.infer<typeof ExportKind>;

export const EXPORT_KIND_LABEL: Record<ExportKind, string> = {
  CLIENTS: 'Clients',
  CASES: 'Cases',
  HEARINGS: 'Hearings',
  INVOICES: 'Invoices',
  EVERYTHING: 'Everything',
};

export const ExportStatus = z.enum(['QUEUED', 'RUNNING', 'READY', 'FAILED', 'EXPIRED']);
export type ExportStatus = z.infer<typeof ExportStatus>;

/**
 * Export a list as it is filtered on screen (the list's own query; its page is ignored), or
 * everything (Admins). Rows are limited to what the person can see.
 */
export const ExportRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('CLIENTS'), filters: ClientsQuery.optional() }),
  z.object({ kind: z.literal('CASES'), filters: CasesQuery.optional() }),
  z.object({ kind: z.literal('HEARINGS'), filters: HearingsQuery.optional() }),
  z.object({ kind: z.literal('INVOICES'), filters: InvoicesQuery.optional() }),
  z.object({ kind: z.literal('EVERYTHING') }),
]);
export type ExportRequest = z.input<typeof ExportRequest>;

export const ExportSummary = z.object({
  id: z.string(),
  kind: ExportKind,
  status: ExportStatus,
  progress: z.number().int(),
  rowCount: z.number().int().nullable(),
  fileName: z.string(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** The file is deleted after this (24 hours after it's ready). */
  expiresAt: z.iso.datetime(),
});
export type ExportSummary = z.infer<typeof ExportSummary>;

/** Your own exports from the last day. */
export const ExportsResponse = z.object({ exports: z.array(ExportSummary) });
export type ExportsResponse = z.infer<typeof ExportsResponse>;

/** What this person may export, and the Admin setting behind the clients list. */
export const ExportAccess = z.object({
  clients: z.boolean(),
  cases: z.boolean(),
  hearings: z.boolean(),
  invoices: z.boolean(),
  everything: z.boolean(),
  /** Admin setting: Lawyers can export the client list (off by default). */
  lawyersExportClients: z.boolean(),
});
export type ExportAccess = z.infer<typeof ExportAccess>;

export const ExportSettingsBody = z.object({ lawyersExportClients: z.boolean() });
export type ExportSettingsBody = z.infer<typeof ExportSettingsBody>;

/** A 5-minute link to the file: GET {API}{path}. */
export const ExportLinkResponse = z.object({ path: z.string(), expiresAt: z.iso.datetime() });
export type ExportLinkResponse = z.infer<typeof ExportLinkResponse>;
