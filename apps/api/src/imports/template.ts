import {
  COURT_TYPE_LABEL,
  IMPORT_FIXED_LISTS,
  IMPORT_MAX_ROWS,
  type ImportList,
  TEMPLATE_SHEETS,
  type TemplateColumn,
} from '@gaskiya/shared';
import ExcelJS from 'exceljs';
import type { CourtType } from '../../generated/prisma/client.js';

export interface TemplateFacts {
  firmName: string;
  courts: { courtType: CourtType; state: string; division: string; name: string }[];
  /** Active members' names, for "Assigned to". */
  members: string[];
}

const EVERGREEN = 'FF012821';
const IVORY = 'FFF7F5EE';
const MUTED = 'FF5C6660';

/** Columns kept as text, so Excel doesn't turn 0803… into a number or 09:30 into a fraction. */
const TEXT_COLUMNS = new Set(['phone', 'suitNumber', 'hearingTime']);

/**
 * The import template (SPEC "Excel import and export"): an Instructions sheet, the three data
 * sheets with dropdowns from Gaskiya's own lists, a Court list to look things up in, and a hidden
 * sheet holding the lists. Built for one firm (its members' names), at request time.
 */
export async function buildTemplate(f: TemplateFacts): Promise<Buffer> {
  return Buffer.from(await templateWorkbook(f).xlsx.writeBuffer());
}

/** The template as a workbook, for adding rows to (Download problem rows). */
export function templateWorkbook(f: TemplateFacts): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Gaskiya';
  wb.created = new Date();

  const lists = listValues(f);
  instructions(wb.addWorksheet('Instructions'), f);
  for (const sheet of TEMPLATE_SHEETS) dataSheet(wb.addWorksheet(sheet.name), sheet.columns);
  courtList(wb.addWorksheet('Court list'), f.courts);

  // The lists the dropdowns point at, one column each.
  const ls = wb.addWorksheet('Lists', { state: 'veryHidden' });
  const listCol = new Map<ImportList, string>();
  (Object.keys(lists) as ImportList[]).forEach((name, i) => {
    const col = ls.getColumn(i + 1);
    col.values = [name, ...lists[name]];
    listCol.set(name, col.letter);
  });
  for (const sheet of TEMPLATE_SHEETS) {
    const ws = wb.getWorksheet(sheet.name)!;
    sheet.columns.forEach((c, i) => {
      if (!c.list) return;
      const n = lists[c.list].length;
      if (!n) return;
      const letter = ws.getColumn(i + 1).letter;
      const ref = `Lists!$${listCol.get(c.list)}$2:$${listCol.get(c.list)}$${n + 1}`;
      ranged(ws).add(`${letter}2:${letter}${IMPORT_MAX_ROWS + 1}`, {
        type: 'list',
        allowBlank: true,
        formulae: [ref],
        showErrorMessage: true,
        // A hint list (divisions, members) lets people type other values: they're checked on upload.
        errorStyle: c.listIsHint ? 'information' : 'stop',
        errorTitle: c.header,
        error: c.listIsHint
          ? 'Not in the list: Gaskiya will check it when you upload.'
          : 'Pick a value from the list.',
      });
    });
  }

  return wb;
}

/** exceljs has range validations (one rule for a whole column) but its types leave them out. */
const ranged = (ws: ExcelJS.Worksheet) =>
  (ws as unknown as { dataValidations: { add(range: string, v: ExcelJS.DataValidation): void } })
    .dataValidations;

function listValues(f: TemplateFacts): Record<ImportList, string[]> {
  const uniq = (xs: string[]) => [...new Set(xs)].sort((a, b) => a.localeCompare(b));
  return {
    ...IMPORT_FIXED_LISTS,
    state: uniq(f.courts.map((c) => c.state)),
    division: uniq(f.courts.map((c) => c.division)),
    member: uniq(f.members),
  };
}

function header(ws: ExcelJS.Worksheet, columns: TemplateColumn[]) {
  const row = ws.getRow(1);
  row.height = 22;
  columns.forEach((c, i) => {
    const cell = row.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EVERGREEN } };
    cell.alignment = { vertical: 'middle' };
    const req = c.required === 'yes' ? 'Required. ' : '';
    if (req || c.note) cell.note = `${req}${c.note}`.trim();
  });
}

function dataSheet(ws: ExcelJS.Worksheet, columns: TemplateColumn[]) {
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width;
    if (TEXT_COLUMNS.has(c.key)) col.numFmt = '@';
    if (c.key === 'hearingDate') col.numFmt = 'dd/mm/yyyy';
  });
  header(ws, columns);
}

function courtList(ws: ExcelJS.Worksheet, courts: TemplateFacts['courts']) {
  const columns = [
    { header: 'Court type', width: 22 },
    { header: 'State', width: 12 },
    { header: 'Division', width: 26 },
    { header: 'Full name', width: 60 },
  ];
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  columns.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));
  header(
    ws,
    columns.map((c) => ({ key: c.header, header: c.header, required: 'no', note: '', width: 0 })),
  );
  const sorted = [...courts].sort(
    (a, b) =>
      a.state.localeCompare(b.state) ||
      COURT_TYPE_LABEL[a.courtType].localeCompare(COURT_TYPE_LABEL[b.courtType]) ||
      a.division.localeCompare(b.division),
  );
  for (const c of sorted) ws.addRow([COURT_TYPE_LABEL[c.courtType], c.state, c.division, c.name]);
}

function instructions(ws: ExcelJS.Worksheet, f: TemplateFacts) {
  ws.getColumn(1).width = 28;
  ws.getColumn(2).width = 12;
  ws.getColumn(3).width = 90;
  const title = ws.addRow([`Import clients and cases into Gaskiya: ${f.firmName}`]);
  title.font = { bold: true, size: 16, color: { argb: EVERGREEN } };
  const lines = [
    'Fill in the Clients, Cases and Parties sheets, then upload this file in Settings → Import and export.',
    'Nothing is saved until you check the preview and confirm. Rows with problems are left out; you can download them, fix them and import them again.',
    'Clients already in Gaskiya are found by name, and cases by suit number, so importing a row twice does not make a copy.',
    'Courts: pick the court type and state, and type the division as it is on the Court list sheet. Close spellings get a suggestion.',
    'Dates are day/month/year, like 14/01/2027. Times are like 09:30.',
    `Up to ${IMPORT_MAX_ROWS.toLocaleString('en-NG')} rows a sheet and 5 MB a file. Leave the header row as it is.`,
  ];
  for (const l of lines) ws.addRow([l]).getCell(1).alignment = { wrapText: false };
  ws.addRow([]);
  for (const sheet of TEMPLATE_SHEETS) {
    const h = ws.addRow([`${sheet.name} sheet`, 'Required', 'What goes in it']);
    h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    h.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EVERGREEN } };
    });
    for (const c of sheet.columns) {
      const r = ws.addRow([
        c.header,
        c.required === 'yes' ? 'Yes' : c.required === 'when' ? 'Sometimes' : '',
        c.note || (c.list ? 'Pick from the list.' : ''),
      ]);
      r.getCell(3).font = { color: { argb: MUTED } };
    }
    ws.addRow([]);
  }
  const ex = ws.addRow(['Examples (type your own rows on the sheets, not here)']);
  ex.font = { bold: true };
  const examples = [
    ['Clients', 'Ngozi Okafor | Individual | 0803 123 4567 | ngozi@example.com'],
    [
      'Cases',
      'Okafor v. Adeyemi | LD/1234/2025 | Ngozi Okafor | Land and property | | Active | High Court | Lagos | Ikeja | | | 14/01/2027 | 09:30 | Mention',
    ],
    ['Parties', 'LD/1234/2025 | Ngozi Okafor | Claimant'],
    ['', 'LD/1234/2025 | Tunde Adeyemi | Defendant'],
  ];
  for (const [s, v] of examples) {
    const r = ws.addRow([s, '', v]);
    r.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: IVORY } };
    });
  }
}
