import { z } from 'zod';
import { Email } from './auth.js';
import { DateKey } from './dates.js';
import { CaseStatus, CaseType, ClientType, CourtType, PartyRole, Role } from './enums.js';
import { PhoneNumber } from './phone.js';

/**
 * The cleaned-up form used for suit numbers and names (SPEC "Cleaned-up forms"): upper case,
 * accents dropped, spaces and punctuation removed. "LD/1234/2025" and "ld 1234 2025" both give
 * "LD12342025". The API sets it on every write.
 */
export function cleanUp(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

// ───────────── Labels ─────────────

export const CLIENT_TYPE_LABEL: Record<ClientType, string> = {
  INDIVIDUAL: 'Individual',
  CORPORATE: 'Company or organisation',
};

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  ACTIVE: 'Active',
  ADJOURNED: 'Adjourned',
  PENDING: 'Pending',
  CLOSED: 'Closed',
};

export const CASE_TYPE_LABEL: Record<CaseType, string> = {
  CIVIL: 'Civil',
  CRIMINAL: 'Criminal',
  LAND_PROPERTY: 'Land and property',
  FAMILY: 'Family',
  PROBATE: 'Probate and estates',
  COMMERCIAL: 'Commercial',
  EMPLOYMENT: 'Employment and labour',
  FUNDAMENTAL_RIGHTS: 'Fundamental rights',
  ELECTION_PETITION: 'Election petition',
  CORPORATE: 'Corporate',
  TAX: 'Tax',
  ARBITRATION: 'Arbitration',
  APPEAL: 'Appeal',
  OTHER: 'Other',
};

export const PARTY_ROLE_LABEL: Record<PartyRole, string> = {
  CLAIMANT: 'Claimant',
  DEFENDANT: 'Defendant',
  APPELLANT: 'Appellant',
  RESPONDENT: 'Respondent',
  APPLICANT: 'Applicant',
  PETITIONER: 'Petitioner',
  PROSECUTION: 'Prosecution',
  ACCUSED: 'Accused',
  INTERVENER: 'Intervener',
  THIRD_PARTY: 'Third party',
  OTHER: 'Other',
};

export const COURT_TYPE_LABEL: Record<CourtType, string> = {
  HIGH_COURT: 'High Court',
  FEDERAL_HIGH_COURT: 'Federal High Court',
  MAGISTRATE_COURT: "Magistrates' Court",
  COURT_OF_APPEAL: 'Court of Appeal',
};

// ───────────── Field helpers ─────────────

const Id = z.uuid('Pick from the list');

/** Optional free text: blank becomes null. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters`)
    .nullish()
    .transform((v) => (v ? v : null));

export const optionalPhone = z
  .string()
  .trim()
  .max(25)
  .nullish()
  .transform((v, ctx) => {
    if (!v) return null;
    const parsed = PhoneNumber.safeParse(v);
    if (!parsed.success) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number, like 0803 123 4567' });
      return z.NEVER;
    }
    return parsed.data;
  });

export const optionalEmail = z
  .string()
  .trim()
  .nullish()
  .transform((v, ctx) => {
    if (!v) return null;
    const parsed = Email.safeParse(v);
    if (!parsed.success) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid email address' });
      return z.NEVER;
    }
    return parsed.data;
  });

const Page = z.coerce.number().int().min(1).max(10_000).default(1);
export const PAGE_SIZE = 50;

/** A person on a firm record: "(former member)" / "(account closed)" already applied. */
export const PersonRef = z.object({ membershipId: z.string(), name: z.string() });
export type PersonRef = z.infer<typeof PersonRef>;

// ───────────── Clients ─────────────

export const ClientBody = z.object({
  type: ClientType,
  name: z.string().trim().min(2, 'Enter the client’s name').max(200),
  phone: optionalPhone,
  email: optionalEmail,
  address: optionalText(500),
  notes: optionalText(5000),
  /** "Agreed to receive updates". Left out = unchanged. Who and when are recorded by the API. */
  agreedToUpdates: z.boolean().optional(),
});
export type ClientBody = z.input<typeof ClientBody>;

export const ClientsQuery = z.object({
  /** Name or phone number. */
  q: z.string().trim().max(100).optional(),
  page: Page,
});
export type ClientsQuery = z.input<typeof ClientsQuery>;

export const ClientSummary = z.object({
  id: z.string(),
  type: ClientType,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  /** Cases this person can see. */
  caseCount: z.number().int(),
});
export type ClientSummary = z.infer<typeof ClientSummary>;

export const ClientsResponse = z.object({
  clients: z.array(ClientSummary),
  page: z.number().int(),
  hasMore: z.boolean(),
});
export type ClientsResponse = z.infer<typeof ClientsResponse>;

// ───────────── Courts and judges ─────────────

export const CourtInfo = z.object({
  id: z.string(),
  state: z.string(),
  courtType: CourtType,
  division: z.string(),
  name: z.string(),
});
export type CourtInfo = z.infer<typeof CourtInfo>;

export const CourtsResponse = z.object({ courts: z.array(CourtInfo) });
export type CourtsResponse = z.infer<typeof CourtsResponse>;

export const JudgeInfo = z.object({
  id: z.string(),
  name: z.string(),
  /** Added by this firm (only this firm sees it). */
  addedByYourFirm: z.boolean(),
});
export type JudgeInfo = z.infer<typeof JudgeInfo>;

export const JudgesResponse = z.object({ judges: z.array(JudgeInfo) });
export type JudgesResponse = z.infer<typeof JudgesResponse>;

export const AddJudgeBody = z.object({
  name: z.string().trim().min(3, 'Enter the judge’s name').max(150),
});
export type AddJudgeBody = z.input<typeof AddJudgeBody>;

// ───────────── Cases ─────────────

export const PartyInput = z.object({
  name: z.string().trim().min(1, 'Enter the party’s name').max(200),
  role: PartyRole,
});
export type PartyInput = z.input<typeof PartyInput>;

const uniqueIds = (max: number) =>
  z
    .array(Id)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, 'Each person once');

const caseFields = {
  title: z.string().trim().min(3, 'Enter a title, like “Okafor v. Adeyemi”').max(300),
  suitNumber: optionalText(100),
  caseType: CaseType,
  caseTypeDetail: optionalText(100),
  status: CaseStatus.default('ACTIVE'),
  clientId: Id,
  courtId: Id.nullish().transform((v) => v ?? null),
  judgeId: Id.nullish().transform((v) => v ?? null),
  parties: z.array(PartyInput).max(50).default([]),
};

function caseRules(
  v: {
    caseType: CaseType;
    caseTypeDetail: string | null;
    courtId: string | null;
    judgeId: string | null;
  },
  ctx: z.RefinementCtx,
) {
  if (v.caseType === 'OTHER' && !v.caseTypeDetail)
    ctx.addIssue({
      code: 'custom',
      path: ['caseTypeDetail'],
      message: 'Say what kind of case this is',
    });
  if (v.judgeId && !v.courtId)
    ctx.addIssue({ code: 'custom', path: ['judgeId'], message: 'Pick the court first' });
}

/** Create: assignees default to the creator (Lawyer or Staff always are). */
export const CreateCaseBody = z
  .object({ ...caseFields, assigneeIds: uniqueIds(100).default([]) })
  .superRefine(caseRules);
export type CreateCaseBody = z.input<typeof CreateCaseBody>;

/** Edit: the case's details and parties. Assignees change through their own endpoint. */
export const UpdateCaseBody = z.object(caseFields).superRefine(caseRules);
export type UpdateCaseBody = z.input<typeof UpdateCaseBody>;

export const SetAssigneesBody = z.object({ membershipIds: uniqueIds(100) });
export type SetAssigneesBody = z.input<typeof SetAssigneesBody>;

/** needs-date: open cases (not closed) with no hearing from today on, longest waiting first. */
export const CaseSort = z.enum(['next-hearing', 'recent', 'needs-date']);
export type CaseSort = z.infer<typeof CaseSort>;

const Flag = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1')
  .default(false);

export const CasesQuery = z.object({
  status: CaseStatus.optional(),
  /** Not closed (any other status). */
  open: Flag,
  caseType: CaseType.optional(),
  courtId: Id.optional(),
  /** A membership id. */
  assigneeId: Id.optional(),
  /** Only cases with no one assigned. */
  unassigned: Flag,
  clientId: Id.optional(),
  /** Opened in Gaskiya between these Lagos dates (imported cases left out). */
  openedFrom: DateKey.optional(),
  openedTo: DateKey.optional(),
  /** Closed between these Lagos dates. */
  closedFrom: DateKey.optional(),
  closedTo: DateKey.optional(),
  /** Open at any time between these Lagos dates. */
  activeFrom: DateKey.optional(),
  activeTo: DateKey.optional(),
  /** Title or suit number. */
  q: z.string().trim().max(100).optional(),
  sort: CaseSort.default('next-hearing'),
  page: Page,
});
export type CasesQuery = z.input<typeof CasesQuery>;

export const CaseSummary = z.object({
  id: z.string(),
  title: z.string(),
  suitNumber: z.string().nullable(),
  caseType: CaseType,
  status: CaseStatus,
  client: z.object({ id: z.string(), name: z.string() }),
  court: z.object({ id: z.string(), name: z.string() }).nullable(),
  assignees: z.array(PersonRef),
  /** Earliest hearing from today (Lagos) onwards. */
  nextHearingAt: z.iso.datetime().nullable(),
  /** Only with sort "needs-date": the latest hearing before today, if any. */
  lastHearingAt: z.iso.datetime().nullable().optional(),
  updatedAt: z.iso.datetime(),
});
export type CaseSummary = z.infer<typeof CaseSummary>;

export const CasesResponse = z.object({
  cases: z.array(CaseSummary),
  page: z.number().int(),
  hasMore: z.boolean(),
});
export type CasesResponse = z.infer<typeof CasesResponse>;

/** The dashboard's case counts (30 Dec 2026), on cases I can see: open cases with no date fixed. */
export const CaseCounts = z.object({ needsDate: z.number().int() });
export type CaseCounts = z.infer<typeof CaseCounts>;

export const CaseDetail = CaseSummary.extend({
  caseTypeDetail: z.string().nullable(),
  court: CourtInfo.nullable(),
  judge: z.object({ id: z.string(), name: z.string() }).nullable(),
  parties: z.array(z.object({ id: z.string(), name: z.string(), role: PartyRole })),
  createdAt: z.iso.datetime(),
  createdByName: z.string().nullable(),
});
export type CaseDetail = z.infer<typeof CaseDetail>;

export const ClientDetail = ClientSummary.extend({
  address: z.string().nullable(),
  notes: z.string().nullable(),
  /** "Agreed to receive updates" (decided 28 Dec 2026). */
  updates: z.object({
    agreed: z.boolean(),
    at: z.iso.datetime().nullable(),
    byName: z.string().nullable(),
  }),
  createdAt: z.iso.datetime(),
  cases: z.array(CaseSummary),
});
export type ClientDetail = z.infer<typeof ClientDetail>;

// ───────────── Colleagues (any role) ─────────────

/** Active colleagues, for assignee pickers and filters. Names and roles only, no emails. */
export const DirectoryResponse = z.object({
  members: z.array(
    z.object({ membershipId: z.string(), fullName: z.string(), role: Role, isYou: z.boolean() }),
  ),
});
export type DirectoryResponse = z.infer<typeof DirectoryResponse>;

// ───────────── Trash (Admin) ─────────────

export const TRASH_DAYS = 30;

export const TrashItem = z.object({
  id: z.string(),
  name: z.string(),
  /** Suit number for cases, client type label for clients. */
  detail: z.string().nullable(),
  deletedAt: z.iso.datetime(),
  deletedByName: z.string().nullable(),
  /** When the daily job deletes it for good. */
  purgeOn: z.iso.datetime(),
  /** Storage it holds: a document's file, or a case's files. Null for clients and invoices. */
  sizeBytes: z.number().int().nullable(),
});
export type TrashItem = z.infer<typeof TrashItem>;

export const TrashResponse = z.object({
  clients: z.array(TrashItem),
  cases: z.array(TrashItem),
  documents: z.array(TrashItem),
  /** Draft invoices (sent ones are cancelled, never trashed). */
  invoices: z.array(TrashItem),
  /** Storage held by the documents listed (what "Empty Trash" frees). */
  documentBytes: z.number().int(),
  /** Storage held by the files of cases in Trash (freed when the case is deleted for good). */
  caseFileBytes: z.number().int(),
});
export type TrashResponse = z.infer<typeof TrashResponse>;

/** "Delete forever" (one document) or "Empty Trash" (every document in Trash). Admins. */
export const TrashDeleteResult = z.object({
  documents: z.number().int(),
  bytes: z.number().int(),
});
export type TrashDeleteResult = z.infer<typeof TrashDeleteResult>;
