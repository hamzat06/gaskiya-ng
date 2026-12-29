import {
  AddJudgeBody,
  CASE_STATUS_LABEL,
  CASE_TYPE_LABEL,
  type CaseStatus,
  type CaseType,
  cleanUp,
  CLIENT_TYPE_LABEL,
  ClientBody,
  type ClientType,
  COURT_TYPE_LABEL,
  type CourtType,
  CreateCaseBody,
  formatDateKey,
  formatTime,
  HEARING_PURPOSE_LABEL,
  HearingBody,
  type HearingPurpose,
  type ImportCaseRow,
  type ImportChoice,
  type ImportClientRow,
  type ImportCounts,
  type ImportPartyRow,
  type ImportPreview,
  type ImportRowState,
  matchLabel,
  PARTY_ROLE_LABEL,
  type PartyRole,
  PartyInput,
  TEMPLATE_SHEETS,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { cellText, parseDate, parseTime, parseYesNo } from './parse-values.js';
import type { CellValue, ReadWorkbook, SheetRow } from './read-workbook.js';
import { looksLike } from './similarity.js';

// ───────────── What the checker knows about the firm ─────────────

export interface CourtFact {
  id: string;
  courtType: CourtType;
  state: string;
  division: string;
  name: string;
}

export interface CheckFacts {
  /** Today in Lagos (YYYY-MM-DD): earlier hearing dates get a warning. */
  today: string;
  importer: { membershipId: string; name: string };
  /** Every client in the firm, Trash included. */
  clients: { id: string; name: string; nameNorm: string; deleted: boolean; createdAt: Date }[];
  /** Existing clients with a very close (not the same) name, by the cleaned sheet name. */
  close: Map<string, { id: string; name: string }[]>;
  /** Every case in the firm, Trash included. */
  cases: { title: string; suitNorm: string | null; clientId: string; deleted: boolean }[];
  courts: CourtFact[];
  /** Judges this firm can see (shared ones and its own). */
  judges: { id: string; courtId: string; name: string; nameNorm: string }[];
  /** Active members. */
  members: { membershipId: string; name: string; nameNorm: string }[];
}

// ───────────── What it works out (kept for saving; never sent to the browser) ─────────────

export interface ClientData {
  type: ClientType;
  name: string;
  nameNorm: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  agreed: boolean;
}

/** A case's client: one in Gaskiya, or a row on the Clients sheet. */
export type ClientRef = { existingId: string } | { row: number };

export interface CaseData {
  title: string;
  suitNumber: string | null;
  suitNorm: string | null;
  caseType: CaseType;
  caseTypeDetail: string | null;
  status: CaseStatus;
  client: ClientRef;
  /** Undefined: decided by the court choice. */
  courtId: string | null | undefined;
  judgeName: string | null;
  assignees: string[];
  hearing: {
    date: string;
    time: string | null;
    purpose: HearingPurpose;
    purposeDetail: string | null;
  } | null;
}

export interface PartyData {
  caseRow: number;
  name: string;
  nameNorm: string;
  role: PartyRole;
}

export type CheckedClient = ImportClientRow & { data: ClientData | null };
export type CheckedCase = ImportCaseRow & { data: CaseData | null };
export type CheckedParty = ImportPartyRow & { data: PartyData | null };

export interface Checked {
  clients: CheckedClient[];
  cases: CheckedCase[];
  parties: CheckedParty[];
}

const HEADER = Object.fromEntries(
  TEMPLATE_SHEETS.flatMap((s) => s.columns.map((c) => [`${s.key}.${c.key}`, c.header])),
);
/** "Phone: enter a phone number…" from a schema's first problem. */
function zodProblems(sheet: string, error: z.ZodError, fields: Record<string, string>): string[] {
  return error.issues.map((i) => {
    const field = fields[String(i.path[0])] ?? String(i.path[0] ?? '');
    const header = HEADER[`${sheet}.${field}`] ?? field;
    return header ? `${header}: ${lower(i.message)}` : i.message;
  });
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

const t = (row: SheetRow, key: string): string => cellText(row.cells[key]).trim();
const has = (row: SheetRow, key: string) => row.cells[key] !== undefined && t(row, key) !== '';
const PLACEHOLDER_ID = '00000000-0000-7000-8000-000000000000';

function rowState(
  problems: string[],
  choice: ImportChoice | null,
  existing = false,
): ImportRowState {
  if (problems.length) return 'PROBLEM';
  if (choice && choice.defaultValue === null) return 'CHOICE';
  return existing ? 'EXISTING' : 'NEW';
}

// ───────────── Clients ─────────────

function checkClients(rows: SheetRow[], f: CheckFacts): CheckedClient[] {
  const byNorm = new Map<string, CheckedClient>();
  const live = groupBy(
    f.clients.filter((c) => !c.deleted),
    (c) => c.nameNorm,
  );
  const trashed = new Set(f.clients.filter((c) => c.deleted).map((c) => c.nameNorm));
  return rows.map((row) => {
    const problems: string[] = [];
    const warnings: string[] = [];
    const name = t(row, 'name');
    const typeText = t(row, 'type');
    const type = typeText ? matchLabel(CLIENT_TYPE_LABEL, typeText) : null;
    if (!typeText) problems.push('Type: pick Individual, or Company or organisation');
    else if (!type)
      problems.push(
        `Type: “${typeText}” isn’t on the list; pick Individual, or Company or organisation`,
      );
    let agreed = false;
    if (has(row, 'agreedToUpdates')) {
      const yn = parseYesNo(row.cells.agreedToUpdates!);
      if (yn.ok) agreed = yn.value;
      else problems.push(`Agreed to receive updates: ${yn.error}`);
    }
    const parsed = ClientBody.safeParse({
      type: type ?? 'INDIVIDUAL',
      name,
      phone: t(row, 'phone') || null,
      email: t(row, 'email') || null,
      address: t(row, 'address') || null,
      notes: t(row, 'notes') || null,
    });
    if (!parsed.success)
      problems.push(
        ...zodProblems('clients', parsed.error, {
          name: 'name',
          phone: 'phone',
          email: 'email',
          address: 'address',
          notes: 'notes',
        }),
      );
    const norm = cleanUp(name);

    const base = {
      row: row.row,
      name,
      type: type ? CLIENT_TYPE_LABEL[type] : typeText || null,
      phone: t(row, 'phone') || null,
      email: t(row, 'email') || null,
      existing: null as ImportClientRow['existing'],
      sameAsRow: null as number | null,
      warnings,
      choice: null as ImportChoice | null,
    };
    if (problems.length)
      return { ...base, state: 'PROBLEM', problems, data: null } as CheckedClient;

    const first = byNorm.get(norm);
    if (first) {
      warnings.push(
        `Same name as row ${first.row}: counted once, and this row’s details aren’t used`,
      );
      const r: CheckedClient = {
        ...base,
        sameAsRow: first.row,
        existing: first.existing,
        state: 'EXISTING',
        problems,
        data: null,
      };
      return r;
    }
    const data: ClientData = {
      type: type!,
      name: parsed.data!.name,
      nameNorm: norm,
      phone: parsed.data!.phone ?? null,
      email: parsed.data!.email ?? null,
      address: parsed.data!.address ?? null,
      notes: parsed.data!.notes ?? null,
      agreed,
    };
    const same = live.get(norm);
    let r: CheckedClient;
    if (same?.length) {
      const pick = newest(same);
      if (same.length > 1)
        warnings.push(`${same.length} clients in Gaskiya are called this: cases go to the newest`);
      r = {
        ...base,
        existing: { id: pick.id, name: pick.name },
        state: 'EXISTING',
        problems,
        data,
      };
    } else if (trashed.has(norm)) {
      problems.push('A client with this name is in Trash: restore them instead, then import again');
      r = { ...base, state: 'PROBLEM', problems, data: null };
    } else {
      const close = f.close.get(norm) ?? [];
      if (close.length) {
        warnings.push(`Close to ${close.map((c) => `“${c.name}”`).join(', ')} already in Gaskiya`);
        base.choice = {
          key: `client:${row.row}`,
          question: `Is “${name}” one of your existing clients?`,
          options: [
            { value: 'new', label: 'No: add as a new client' },
            ...close.map((c) => ({ value: `existing:${c.id}`, label: `Yes: ${c.name}` })),
          ],
          defaultValue: 'new',
        };
      }
      r = { ...base, state: 'NEW', problems, data };
    }
    byNorm.set(norm, r);
    return r;
  });
}

const newest = <T extends { createdAt: Date }>(xs: T[]) =>
  xs.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}

// ───────────── Courts ─────────────

type CourtMatch =
  | { kind: 'none' }
  | { kind: 'found'; court: CourtFact }
  | { kind: 'choice'; question: string; suggestions: CourtFact[] }
  | { kind: 'problem'; message: string };

const plainState = (s: string) =>
  cleanUp(
    s
      .replace(/\bstate\b/i, '')
      .replace(/^abuja$/i, 'FCT')
      .replace(/federal capital territory/i, 'FCT'),
  );

export function matchCourt(row: SheetRow, courts: CourtFact[]): CourtMatch {
  const typeText = t(row, 'courtType');
  const stateText = t(row, 'state');
  const division = t(row, 'division');
  if (!typeText && !stateText && !division) return { kind: 'none' };
  const type = typeText ? matchLabel(COURT_TYPE_LABEL, typeText) : null;
  if (typeText && !type)
    return { kind: 'problem', message: `Court type: “${typeText}” isn’t on the list` };
  let pool = type ? courts.filter((c) => c.courtType === type) : courts;
  if (stateText) {
    const inState = pool.filter((c) => plainState(c.state) === plainState(stateText));
    if (!inState.length)
      return {
        kind: 'choice',
        question: `Court: Gaskiya’s court list doesn’t have ${type ? COURT_TYPE_LABEL[type] : 'a court'} in “${stateText}” yet`,
        suggestions: [],
      };
    pool = inState;
  }
  const typed = [type ? COURT_TYPE_LABEL[type] : '', stateText, division ? `“${division}”` : '']
    .filter(Boolean)
    .join(', ');
  if (!division) {
    if (pool.length === 1) return { kind: 'found', court: pool[0]! };
    return {
      kind: 'choice',
      question: `Court: which ${typed} court? Add the division to the file, or pick one`,
      suggestions: pool.length <= 12 ? sortCourts(pool) : [],
    };
  }
  const exact = pool.filter((c) => cleanUp(c.division) === cleanUp(division));
  if (exact.length === 1) return { kind: 'found', court: exact[0]! };
  if (exact.length > 1)
    return {
      kind: 'choice',
      question: `Court: more than one court matches ${typed}`,
      suggestions: sortCourts(exact),
    };
  const close = pool.filter((c) => looksLike(division, c.division)).slice(0, 5);
  if (close.length === 1)
    return {
      kind: 'choice',
      question: `Court: did you mean ${close[0]!.name}?`,
      suggestions: close,
    };
  if (close.length)
    return {
      kind: 'choice',
      question: `Court: which court did you mean by ${typed}?`,
      suggestions: sortCourts(close),
    };
  return {
    kind: 'choice',
    question: `Court: no court in Gaskiya’s list matches ${typed}`,
    suggestions: [],
  };
}

const sortCourts = (xs: CourtFact[]) => [...xs].sort((a, b) => a.name.localeCompare(b.name));

function courtChoice(
  row: number,
  m: Extract<CourtMatch, { kind: 'choice' }>,
  judge: string | null,
): ImportChoice {
  return {
    key: `court:${row}`,
    question: m.question,
    options: [
      ...m.suggestions.map((c) => ({ value: `court:${c.id}`, label: c.name })),
      {
        value: 'none',
        label: judge ? 'Import without a court (and without the judge)' : 'Import without a court',
      },
      { value: 'skip', label: 'Leave this case out' },
    ],
    defaultValue: null,
  };
}

// ───────────── Cases ─────────────

function checkCases(rows: SheetRow[], clients: CheckedClient[], f: CheckFacts): CheckedCase[] {
  const sheetClients = new Map<string, CheckedClient>();
  const problemClients = new Map<string, CheckedClient>();
  for (const c of clients) {
    const n = cleanUp(c.name);
    if (c.state === 'PROBLEM') {
      if (!problemClients.has(n)) problemClients.set(n, c);
    } else if (c.sameAsRow === null && !sheetClients.has(n)) sheetClients.set(n, c);
  }
  const live = groupBy(
    f.clients.filter((c) => !c.deleted),
    (c) => c.nameNorm,
  );
  const trashedClients = new Set(f.clients.filter((c) => c.deleted).map((c) => c.nameNorm));
  const suitInGaskiya = new Map(f.cases.filter((c) => c.suitNorm).map((c) => [c.suitNorm!, c]));
  const titleClient = new Set(
    f.cases.filter((c) => !c.deleted).map((c) => `${cleanUp(c.title)}|${c.clientId}`),
  );
  const membersByNorm = groupBy(f.members, (m) => m.nameNorm);
  const suitInFile = new Map<string, number>();

  return rows.map((row) => {
    const problems: string[] = [];
    const warnings: string[] = [];
    const title = t(row, 'title');
    const suitNumber = t(row, 'suitNumber') || null;
    const clientName = t(row, 'clientName');

    // Type and status.
    const typeText = t(row, 'caseType');
    const caseType = typeText ? matchLabel(CASE_TYPE_LABEL, typeText) : null;
    if (!typeText) problems.push('Case type: pick one from the list');
    else if (!caseType) problems.push(`Case type: “${typeText}” isn’t on the list`);
    const statusText = t(row, 'status');
    const status = statusText ? matchLabel(CASE_STATUS_LABEL, statusText) : 'ACTIVE';
    if (!status) problems.push(`Status: “${statusText}” isn’t on the list`);

    const parsed = CreateCaseBody.safeParse({
      title,
      suitNumber,
      caseType: caseType ?? 'CIVIL',
      caseTypeDetail: t(row, 'caseTypeDetail') || null,
      status: status ?? 'ACTIVE',
      clientId: PLACEHOLDER_ID,
      courtId: null,
      judgeId: null,
    });
    if (!parsed.success)
      problems.push(
        ...zodProblems('cases', parsed.error, {
          title: 'title',
          suitNumber: 'suitNumber',
          caseTypeDetail: 'caseTypeDetail',
        }),
      );

    // Its client.
    const norm = cleanUp(clientName);
    let client: ClientRef | null = null;
    const onSheet = sheetClients.get(norm);
    if (!clientName) problems.push('Client name: enter the client’s name');
    else if (onSheet)
      client =
        onSheet.existing && onSheet.state === 'EXISTING'
          ? { existingId: onSheet.existing.id }
          : { row: onSheet.row };
    else if (problemClients.has(norm))
      problems.push(
        `Its client is on row ${problemClients.get(norm)!.row} of the Clients sheet, which has a problem`,
      );
    else if (live.get(norm)?.length) client = { existingId: newest(live.get(norm)!).id };
    else if (trashedClients.has(norm))
      problems.push(`Client “${clientName}” is in Trash: restore them, then import again`);
    else
      problems.push(
        `Client “${clientName}” isn’t on the Clients sheet or in Gaskiya: add them to the Clients sheet`,
      );

    // Suit number: never two cases with the same one.
    const suitNorm = suitNumber ? cleanUp(suitNumber) || null : null;
    if (suitNorm) {
      const there = suitInGaskiya.get(suitNorm);
      const earlier = suitInFile.get(suitNorm);
      if (there?.deleted)
        problems.push('A case with this suit number is in Trash: restore it instead');
      else if (there) problems.push(`Already in Gaskiya as “${there.title}”`);
      else if (earlier) problems.push(`Same suit number as row ${earlier}`);
      else suitInFile.set(suitNorm, row.row);
    } else if (
      client &&
      'existingId' in client &&
      titleClient.has(`${cleanUp(title)}|${client.existingId}`)
    ) {
      warnings.push(
        'This client already has a case with this title in Gaskiya: check it isn’t the same case',
      );
    }

    // Court and judge.
    const judgeName = t(row, 'judge') || null;
    const court = matchCourt(row, f.courts);
    let courtId: string | null | undefined = null;
    let courtName: string | null = null;
    let choice: ImportChoice | null = null;
    if (court.kind === 'problem') problems.push(court.message);
    else if (court.kind === 'found') {
      courtId = court.court.id;
      courtName = court.court.name;
    } else if (court.kind === 'choice') {
      courtId = undefined;
      choice = courtChoice(row.row, court, judgeName);
    }
    if (judgeName) {
      const j = AddJudgeBody.safeParse({ name: judgeName });
      if (!j.success) problems.push(`Judge: ${lower(j.error.issues[0]!.message)}`);
      else if (court.kind === 'none')
        problems.push('Judge: add the court too (court type, state and division)');
      else if (
        courtId &&
        !f.judges.some((x) => x.courtId === courtId && x.nameNorm === cleanUp(judgeName))
      )
        warnings.push(`New judge “${judgeName}”: added to ${courtName} for your firm`);
    }

    // Who it's assigned to.
    const assignees: string[] = [];
    const assignedNames: string[] = [];
    const assignedText = t(row, 'assignedTo');
    if (!assignedText) {
      assignees.push(f.importer.membershipId);
      assignedNames.push(f.importer.name);
    } else
      for (const n of assignedText
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        const found = membersByNorm.get(cleanUp(n)) ?? [];
        if (found.length === 1) {
          if (!assignees.includes(found[0]!.membershipId)) {
            assignees.push(found[0]!.membershipId);
            assignedNames.push(found[0]!.name);
          }
        } else if (found.length > 1)
          problems.push(
            `Assigned to: two members are called “${n}”; assign them in Gaskiya after the import`,
          );
        else problems.push(`Assigned to: no member of your firm is called “${n}”`);
      }

    // The next hearing.
    let hearing: CaseData['hearing'] = null;
    let hearingText: string | null = null;
    const hasDate = has(row, 'hearingDate');
    if (hasDate) {
      const date = parseDate(row.cells.hearingDate as CellValue);
      const time = has(row, 'hearingTime') ? parseTime(row.cells.hearingTime as CellValue) : null;
      const purposeText = t(row, 'hearingPurpose');
      const purpose = purposeText ? matchLabel(HEARING_PURPOSE_LABEL, purposeText) : null;
      if (!date.ok) problems.push(`Next hearing date: ${date.error}`);
      if (time && !time.ok) problems.push(`Next hearing time: ${time.error}`);
      if (!purposeText)
        problems.push('Next hearing purpose: needed with a hearing date (pick one from the list)');
      else if (!purpose) problems.push(`Next hearing purpose: “${purposeText}” isn’t on the list`);
      if (date.ok && purpose && (!time || time.ok)) {
        const h = HearingBody.safeParse({
          date: date.value,
          time: time?.ok ? time.value : null,
          purpose,
          purposeDetail: t(row, 'hearingPurposeDetail') || null,
        });
        if (!h.success)
          problems.push(
            ...zodProblems('cases', h.error, {
              date: 'hearingDate',
              time: 'hearingTime',
              purposeDetail: 'hearingPurposeDetail',
            }),
          );
        else {
          hearing = {
            date: h.data.date,
            time: h.data.time,
            purpose: h.data.purpose,
            purposeDetail: h.data.purposeDetail,
          };
          hearingText = `${formatDateKey(hearing.date)}${hearing.time ? `, ${formatTime(hearing.time)}` : ''} · ${HEARING_PURPOSE_LABEL[hearing.purpose]}`;
          if (hearing.date < f.today)
            warnings.push(
              'Next hearing date has passed: it’s recorded as a past hearing with no outcome',
            );
        }
      }
    } else if (has(row, 'hearingTime') || has(row, 'hearingPurpose'))
      problems.push('Next hearing date: add the date, or clear the time and purpose');

    const data: CaseData | null = problems.length
      ? null
      : {
          title: parsed.data!.title,
          suitNumber: parsed.data!.suitNumber ?? null,
          suitNorm,
          caseType: caseType!,
          caseTypeDetail: parsed.data!.caseTypeDetail ?? null,
          status: status!,
          client: client!,
          courtId,
          judgeName,
          assignees,
          hearing,
        };
    return {
      row: row.row,
      title,
      suitNumber,
      clientName,
      caseType: caseType ? CASE_TYPE_LABEL[caseType] : typeText || null,
      status: status ? CASE_STATUS_LABEL[status] : statusText,
      court: courtName,
      judge: judgeName,
      assignedTo: assignedNames,
      hearing: hearingText,
      parties: 0,
      state: rowState(problems, choice),
      problems,
      warnings,
      choice: problems.length ? null : choice,
      data,
    };
  });
}

// ───────────── Parties ─────────────

function checkParties(rows: SheetRow[], cases: CheckedCase[]): CheckedParty[] {
  const bySuit = new Map<string, CheckedCase>();
  const byTitle = groupBy(
    cases.filter((c) => !c.suitNumber),
    (c) => cleanUp(c.title),
  );
  for (const c of cases)
    if (c.suitNumber && !bySuit.has(cleanUp(c.suitNumber))) bySuit.set(cleanUp(c.suitNumber), c);
  const perCase = new Map<number, number>();

  return rows.map((row) => {
    const problems: string[] = [];
    const ref = t(row, 'case');
    const name = t(row, 'name');
    const roleText = t(row, 'role');
    const role = roleText ? matchLabel(PARTY_ROLE_LABEL, roleText) : null;
    if (!roleText) problems.push('Role: pick one from the list');
    else if (!role) problems.push(`Role: “${roleText}” isn’t on the list`);
    const p = PartyInput.safeParse({ name, role: role ?? 'OTHER' });
    if (!p.success) problems.push(...zodProblems('parties', p.error, { name: 'name' }));

    let kase: CheckedCase | undefined;
    if (!ref) problems.push('Case: enter the case’s suit number, or its title if it has none');
    else {
      kase = bySuit.get(cleanUp(ref));
      if (!kase) {
        const titled = byTitle.get(cleanUp(ref)) ?? [];
        if (titled.length > 1)
          problems.push(
            `Case: ${titled.length} cases on the Cases sheet are called “${ref}”; use the suit number`,
          );
        kase = titled.length === 1 ? titled[0] : undefined;
        if (!kase && titled.length <= 1)
          problems.push(`Case: no case on the Cases sheet has the suit number or title “${ref}”`);
      }
      if (kase?.state === 'PROBLEM')
        problems.push(`Its case is on row ${kase.row} of the Cases sheet, which has a problem`);
    }
    if (kase && !problems.length) {
      const n = (perCase.get(kase.row) ?? 0) + 1;
      perCase.set(kase.row, n);
      if (n > 50) problems.push('A case can have up to 50 parties');
      else kase.parties = n;
    }
    return {
      row: row.row,
      case: ref,
      name,
      role: role ? PARTY_ROLE_LABEL[role] : roleText || null,
      state: problems.length ? 'PROBLEM' : 'NEW',
      problems,
      warnings: [],
      choice: null,
      data:
        problems.length || !kase
          ? null
          : { caseRow: kase.row, name: p.data!.name, nameNorm: cleanUp(p.data!.name), role: role! },
    };
  });
}

// ───────────── All of it ─────────────

/** Checks every row of the three sheets against the firm's data. Pure: the facts are loaded first. */
export function checkRows(wb: ReadWorkbook, f: CheckFacts): Checked {
  const clients = checkClients(wb.clients, f);
  const cases = checkCases(wb.cases, clients, f);
  const parties = checkParties(wb.parties, cases);
  return { clients, cases, parties };
}

/** The rows as the browser sees them (no internal data). */
export function toPreview(c: Checked): ImportPreview {
  const strip = <T extends { data: unknown }>({ data: _d, ...rest }: T) => rest;
  return {
    clients: c.clients.map(strip),
    cases: c.cases.map(strip),
    parties: c.parties.map(strip),
  };
}

export function countRows(c: Checked): ImportCounts {
  const count = (rows: { state: ImportRowState }[]) => ({
    rows: rows.length,
    new: rows.filter((r) => r.state === 'NEW').length,
    existing: rows.filter((r) => r.state === 'EXISTING').length,
    choices: rows.filter((r) => r.state === 'CHOICE').length,
    problems: rows.filter((r) => r.state === 'PROBLEM').length,
  });
  return {
    clients: count(c.clients),
    cases: count(c.cases),
    parties: count(c.parties),
    hearings: c.cases.filter((r) => r.state !== 'PROBLEM' && r.hearing).length,
    saved: null,
  };
}

/** Every choice in the preview, by key. */
export const choicesOf = (c: Checked): ImportChoice[] =>
  [...c.clients, ...c.cases].flatMap((r) => (r.choice ? [r.choice] : []));
