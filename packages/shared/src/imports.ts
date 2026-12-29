import {
  CASE_STATUS_LABEL,
  CASE_TYPE_LABEL,
  CLIENT_TYPE_LABEL,
  COURT_TYPE_LABEL,
  PARTY_ROLE_LABEL,
} from './cases.js';
import { HEARING_PURPOSE_LABEL } from './hearings.js';

// ───────────── Excel import and export (decided 29 Dec 2026) ─────────────

/** Largest file an Admin may upload. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** Most data rows on one sheet. */
export const IMPORT_MAX_ROWS = 5000;
/** An unconfirmed preview is thrown away after this many days. */
export const IMPORT_KEEP_DAYS = 7;
/** "Undo this import" works for this many days after it finished. */
export const IMPORT_UNDO_DAYS = 7;
/** Export files are deleted after this many hours. */
export const EXPORT_KEEP_HOURS = 24;
/** A non-Admin export with more rows than this emails the firm's Admins. */
export const EXPORT_NOTIFY_ROWS = 50;

/** The dropdown lists in the template, from Gaskiya's own labels. */
export type ImportList =
  | 'clientType'
  | 'caseType'
  | 'caseStatus'
  | 'courtType'
  | 'state'
  | 'division'
  | 'member'
  | 'purpose'
  | 'partyRole'
  | 'yesNo';

export interface TemplateColumn {
  key: string;
  header: string;
  /** Required always, or only in some cases (the note says when). */
  required: 'yes' | 'when' | 'no';
  /** What goes in it, for the Instructions sheet and the header's comment. */
  note: string;
  width: number;
  list?: ImportList;
  /** A list the cell may go beyond (names typed in full, several names). */
  listIsHint?: boolean;
}

export interface TemplateSheet {
  key: 'clients' | 'cases' | 'parties';
  name: string;
  columns: TemplateColumn[];
}

export const CLIENT_COLUMNS: TemplateColumn[] = [
  { key: 'name', header: 'Client name', required: 'yes', width: 30, note: '2 to 200 characters.' },
  {
    key: 'type',
    header: 'Type',
    required: 'yes',
    width: 26,
    list: 'clientType',
    note: 'Individual, or Company or organisation.',
  },
  {
    key: 'phone',
    header: 'Phone',
    required: 'no',
    width: 18,
    note: 'Any Nigerian format, like 0803 123 4567. Saved as +234…',
  },
  { key: 'email', header: 'Email', required: 'no', width: 28, note: '' },
  { key: 'address', header: 'Address', required: 'no', width: 36, note: '' },
  { key: 'notes', header: 'Notes', required: 'no', width: 36, note: 'Up to 5,000 characters.' },
  {
    key: 'agreedToUpdates',
    header: 'Agreed to receive updates',
    required: 'no',
    width: 16,
    list: 'yesNo',
    note: 'Yes only if the client agreed to receive case updates. You are recorded as the person who confirmed it.',
  },
];

export const CASE_COLUMNS: TemplateColumn[] = [
  {
    key: 'title',
    header: 'Case title',
    required: 'yes',
    width: 34,
    note: 'Like “Okafor v. Adeyemi”.',
  },
  {
    key: 'suitNumber',
    header: 'Suit number',
    required: 'no',
    width: 20,
    note: 'Used to find cases already in Gaskiya.',
  },
  {
    key: 'clientName',
    header: 'Client name',
    required: 'yes',
    width: 30,
    note: 'As on the Clients sheet, or a client already in Gaskiya.',
  },
  { key: 'caseType', header: 'Case type', required: 'yes', width: 22, list: 'caseType', note: '' },
  {
    key: 'caseTypeDetail',
    header: 'Case type detail',
    required: 'when',
    width: 22,
    note: 'Needed when the case type is Other.',
  },
  {
    key: 'status',
    header: 'Status',
    required: 'no',
    width: 13,
    list: 'caseStatus',
    note: 'Active if blank.',
  },
  {
    key: 'courtType',
    header: 'Court type',
    required: 'no',
    width: 22,
    list: 'courtType',
    note: 'With State and Division, matched to the Court list sheet.',
  },
  { key: 'state', header: 'State', required: 'no', width: 12, list: 'state', note: '' },
  {
    key: 'division',
    header: 'Division',
    required: 'no',
    width: 22,
    list: 'division',
    listIsHint: true,
    note: 'Like Ikeja. Close spellings get a suggestion.',
  },
  {
    key: 'judge',
    header: 'Judge',
    required: 'no',
    width: 24,
    note: 'Needs a court. A judge not yet in Gaskiya is added for your firm.',
  },
  {
    key: 'assignedTo',
    header: 'Assigned to',
    required: 'no',
    width: 28,
    list: 'member',
    listIsHint: true,
    note: 'Members’ names, separated by commas. Blank: you.',
  },
  {
    key: 'hearingDate',
    header: 'Next hearing date',
    required: 'no',
    width: 16,
    note: 'Day/month/year, like 14/01/2027.',
  },
  {
    key: 'hearingTime',
    header: 'Next hearing time',
    required: 'no',
    width: 14,
    note: 'Like 09:30. Optional.',
  },
  {
    key: 'hearingPurpose',
    header: 'Next hearing purpose',
    required: 'when',
    width: 22,
    list: 'purpose',
    note: 'Needed when there is a date.',
  },
  {
    key: 'hearingPurposeDetail',
    header: 'Purpose detail',
    required: 'when',
    width: 22,
    note: 'Needed when the purpose is Other.',
  },
];

export const PARTY_COLUMNS: TemplateColumn[] = [
  {
    key: 'case',
    header: 'Case',
    required: 'yes',
    width: 30,
    note: 'The case’s suit number, or its title if it has none, as on the Cases sheet.',
  },
  { key: 'name', header: 'Party name', required: 'yes', width: 30, note: '' },
  { key: 'role', header: 'Role', required: 'yes', width: 16, list: 'partyRole', note: '' },
];

export const TEMPLATE_SHEETS: TemplateSheet[] = [
  { key: 'clients', name: 'Clients', columns: CLIENT_COLUMNS },
  { key: 'cases', name: 'Cases', columns: CASE_COLUMNS },
  { key: 'parties', name: 'Parties', columns: PARTY_COLUMNS },
];

/** The column a problem row's reason goes in, in "Download problem rows". */
export const PROBLEM_COLUMN = 'Error';

/** The fixed lists, as the template shows them. */
export const IMPORT_FIXED_LISTS = {
  clientType: Object.values(CLIENT_TYPE_LABEL),
  caseType: Object.values(CASE_TYPE_LABEL),
  caseStatus: Object.values(CASE_STATUS_LABEL),
  courtType: Object.values(COURT_TYPE_LABEL),
  purpose: Object.values(HEARING_PURPOSE_LABEL),
  partyRole: Object.values(PARTY_ROLE_LABEL),
  yesNo: ['Yes', 'No'],
} satisfies Partial<Record<ImportList, string[]>>;

/** Words people often type for a value, besides its label and code. */
const ALIASES: Record<string, string[]> = {
  CORPORATE: ['company', 'organisation', 'organization', 'corporate', 'business', 'ltd', 'plc'],
  INDIVIDUAL: ['person', 'individual'],
  LAND_PROPERTY: ['land', 'property'],
  PROBATE: ['probate', 'estate', 'estates'],
  EMPLOYMENT: ['employment', 'labour', 'labor'],
  FEDERAL_HIGH_COURT: ['fhc', 'federal high court'],
  HIGH_COURT: ['high court', 'state high court', 'hc'],
  MAGISTRATE_COURT: ['magistrate', 'magistrates', 'magistrate court', 'magistrates court'],
  COURT_OF_APPEAL: ['court of appeal', 'appeal court', 'coa'],
  ADOPTION: ['adoption', 'adoption of addresses', 'addresses'],
  THIRD_PARTY: ['third party'],
  CLAIMANT: ['plaintiff', 'claimant'],
  PROSECUTION: ['prosecution', 'prosecutor', 'state', 'complainant'],
  ACCUSED: ['accused', 'defendant (criminal)'],
};

const simple = (v: string) =>
  v
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * The code for what someone typed: a label, the code itself, or a common alias, any case and
 * punctuation. Null when it matches nothing.
 */
export function matchLabel<K extends string>(labels: Record<K, string>, typed: string): K | null {
  const t = simple(typed);
  if (!t) return null;
  for (const [code, label] of Object.entries(labels) as [K, string][]) {
    if (simple(label) === t || simple(code) === t) return code;
    if ((ALIASES[code] ?? []).some((a) => simple(a) === t)) return code;
  }
  return null;
}
