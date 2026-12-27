import { z } from 'zod';
import { DocumentType, TextStatus } from './enums.js';

export const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = {
  PROCESS: 'Process',
  MOTION: 'Motion',
  JUDGMENT: 'Judgment',
  CORRESPONDENCE: 'Correspondence',
  EVIDENCE: 'Evidence',
  OTHER: 'Other',
};

/** SPEC "Documents": max 50 MB per file. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Minutes a download link works for (CLAUDE.md "Documents"). */
export const DOWNLOAD_LINK_MINUTES = 5;

/**
 * Decision 2 (1 Jan): the files a firm may upload. The API checks the file's contents, not only
 * its name. `accept` is for the browser's file picker.
 */
export const ALLOWED_UPLOADS = [
  { ext: 'pdf', mime: 'application/pdf', label: 'PDF' },
  { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word' },
  { ext: 'doc', mime: 'application/msword', label: 'Word (old)' },
  { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel' },
  { ext: 'txt', mime: 'text/plain', label: 'Text' },
  { ext: 'jpg', mime: 'image/jpeg', label: 'Photo' },
  { ext: 'png', mime: 'image/png', label: 'Image' },
  { ext: 'heic', mime: 'image/heic', label: 'Photo' },
] as const;

export const UPLOAD_ACCEPT = [
  ...ALLOWED_UPLOADS.map((a) => `.${a.ext}`),
  '.jpeg',
  ...new Set(ALLOWED_UPLOADS.map((a) => a.mime)),
].join(',');

/** Multipart fields sent with the file. */
export const UploadDocumentFields = z.object({ docType: DocumentType });
export type UploadDocumentFields = z.input<typeof UploadDocumentFields>;

export const CaseDocument = z.object({
  id: z.string(),
  caseId: z.string(),
  docType: DocumentType,
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  uploadedByName: z.string(),
  createdAt: z.iso.datetime(),
  textStatus: TextStatus,
  /** Admins move documents to trash. */
  canTrash: z.boolean(),
});
export type CaseDocument = z.infer<typeof CaseDocument>;

export const CaseDocumentsResponse = z.object({ documents: z.array(CaseDocument) });
export type CaseDocumentsResponse = z.infer<typeof CaseDocumentsResponse>;

/** A link on the API (a path; the web app adds the API's address). Works for 5 minutes. */
export const DocumentLinkQuery = z.object({
  /** inline: open in the browser where it can (PDF, images); otherwise download. */
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
});
export type DocumentLinkQuery = z.input<typeof DocumentLinkQuery>;

export const DocumentLinkResponse = z.object({ path: z.string(), expiresAt: z.iso.datetime() });
export type DocumentLinkResponse = z.infer<typeof DocumentLinkResponse>;

/** Settings → Storage (Admins). Trashed files count until purged (decision 3). */
export const StorageUsage = z.object({
  usedBytes: z.number().int(),
  trashBytes: z.number().int(),
  limitBytes: z.number().int().nullable(),
  documents: z.number().int(),
  byType: z.array(z.object({ docType: DocumentType, bytes: z.number().int(), count: z.number().int() })),
});
export type StorageUsage = z.infer<typeof StorageUsage>;

/** "3.2 GB", "640 KB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
