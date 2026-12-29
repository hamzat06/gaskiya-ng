import { cleanUp, type ImportPreview } from '@gaskiya/shared';
import type { CaseData, CheckFacts, Checked, ClientData, PartyData } from './check.js';

export interface PlannedCase {
  row: number;
  data: CaseData;
  /** An existing client, or the index of a client in `clients`. */
  client: { existingId: string } | { newIndex: number };
  courtId: string | null;
  /** An existing judge, or one to add for the firm (index into `judges`). */
  judge: { id: string } | { newIndex: number } | null;
}

export interface ImportPlan {
  clients: (ClientData & { row: number })[];
  judges: { courtId: string; name: string; nameNorm: string }[];
  cases: PlannedCase[];
  parties: (PartyData & { caseIndex: number })[];
}

export type PlanResult = { ok: true; plan: ImportPlan } | { ok: false; reason: string };

const CHANGED =
  'Gaskiya’s records changed since you checked the preview (for example, someone added one of these clients or cases). Nothing was imported: upload the file again to see the new preview.';

/**
 * What Confirm saves, from the rows checked again just now and the Admin's choices. Refuses when
 * the fresh check differs from the preview the Admin saw, or a question has no answer.
 */
export function planImport(
  fresh: Checked,
  seen: ImportPreview,
  choices: Record<string, string>,
  facts: Pick<CheckFacts, 'judges'>,
): PlanResult {
  // The rows, their states and their questions must be what the Admin confirmed.
  const shape = (
    rows: {
      row: number;
      state: string;
      choice: { key: string; options: { value: string }[] } | null;
    }[],
  ) =>
    JSON.stringify(
      rows.map((r) => [
        r.row,
        r.state,
        r.choice?.key ?? null,
        r.choice?.options.map((o) => o.value) ?? null,
      ]),
    );
  for (const k of ['clients', 'cases', 'parties'] as const)
    if (shape(fresh[k]) !== shape(seen[k])) return { ok: false, reason: CHANGED };

  const answer = (c: {
    key: string;
    options: { value: string }[];
    defaultValue: string | null;
  }) => {
    const v = choices[c.key] ?? c.defaultValue;
    return v !== null && c.options.some((o) => o.value === v) ? v : null;
  };

  // Clients: new ones, or the existing client the Admin said a row is.
  const plan: ImportPlan = { clients: [], judges: [], cases: [], parties: [] };
  const clientRow = new Map<number, PlannedCase['client']>();
  for (const c of fresh.clients) {
    if (c.state === 'PROBLEM' || !c.data || c.sameAsRow !== null) continue;
    if (c.state === 'EXISTING' && c.existing) {
      clientRow.set(c.row, { existingId: c.existing.id });
      continue;
    }
    const v = c.choice ? answer(c.choice) : 'new';
    if (v === null) return { ok: false, reason: 'Answer every question in the preview first.' };
    if (v.startsWith('existing:'))
      clientRow.set(c.row, { existingId: v.slice('existing:'.length) });
    else {
      clientRow.set(c.row, { newIndex: plan.clients.length });
      plan.clients.push({ ...c.data, row: c.row });
    }
  }

  // Cases, their courts and judges.
  const judgeKey = new Map<string, number>();
  const caseIndex = new Map<number, number>();
  for (const c of fresh.cases) {
    if (c.state === 'PROBLEM' || !c.data) continue;
    let courtId = c.data.courtId ?? null;
    let keepJudge = true;
    if (c.choice) {
      const v = answer(c.choice);
      if (v === null) return { ok: false, reason: 'Answer every question in the preview first.' };
      if (v === 'skip') continue;
      if (v === 'none') {
        courtId = null;
        keepJudge = false;
      } else courtId = v.slice('court:'.length);
    }
    const client = 'existingId' in c.data.client ? c.data.client : clientRow.get(c.data.client.row);
    if (!client) return { ok: false, reason: CHANGED };
    let judge: PlannedCase['judge'] = null;
    if (courtId && keepJudge && c.data.judgeName) {
      const norm = cleanUp(c.data.judgeName);
      const known = facts.judges.find((j) => j.courtId === courtId && j.nameNorm === norm);
      if (known) judge = { id: known.id };
      else {
        const k = `${courtId}|${norm}`;
        if (!judgeKey.has(k)) {
          judgeKey.set(k, plan.judges.length);
          plan.judges.push({ courtId, name: c.data.judgeName, nameNorm: norm });
        }
        judge = { newIndex: judgeKey.get(k)! };
      }
    }
    caseIndex.set(c.row, plan.cases.length);
    plan.cases.push({ row: c.row, data: c.data, client, courtId, judge });
  }

  // Parties of the cases being saved.
  for (const p of fresh.parties) {
    if (p.state === 'PROBLEM' || !p.data) continue;
    const i = caseIndex.get(p.data.caseRow);
    if (i !== undefined) plan.parties.push({ ...p.data, caseIndex: i });
  }
  return { ok: true, plan };
}
