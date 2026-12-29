import { cleanUp, IMPORT_MAX_ROWS, TEMPLATE_SHEETS, type TemplateSheet } from '@gaskiya/shared';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

/** A cell as the checker sees it: text, or a date Excel stored as a date. */
export type CellValue = string | Date;

export interface SheetRow {
  /** The row number in Excel. */
  row: number;
  /** By column key (TemplateColumn.key); blank cells left out. */
  cells: Record<string, CellValue>;
}

export interface ReadWorkbook {
  clients: SheetRow[];
  cases: SheetRow[];
  parties: SheetRow[];
}

/** A file that isn't a usable import. The message is shown to the Admin as it is. */
export class ImportFileError extends Error {}

/** Unpacked, a 5 MB .xlsx is rarely past 60 MB; more is a "zip bomb" or not a spreadsheet. */
const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;

const NOT_TEMPLATE =
  'This file isn’t the Gaskiya template. Download the template from Settings → Import and export, fill it in and upload that.';

/**
 * Reads the three data sheets of an uploaded template. Columns are found by their header text,
 * so moved columns still work; extra columns are ignored. Formulas count as the value they show.
 */
export async function readWorkbook(file: Buffer): Promise<ReadWorkbook> {
  await checkZip(file);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(file as unknown as ArrayBuffer);
  } catch {
    throw new ImportFileError(
      'Gaskiya couldn’t open this file. Save it in Excel as an .xlsx workbook and upload it again.',
    );
  }
  const found = TEMPLATE_SHEETS.filter((s) => wb.getWorksheet(s.name));
  if (!found.some((s) => s.key === 'clients' || s.key === 'cases'))
    throw new ImportFileError(NOT_TEMPLATE);

  const out: ReadWorkbook = { clients: [], cases: [], parties: [] };
  for (const sheet of TEMPLATE_SHEETS) {
    const ws = wb.getWorksheet(sheet.name);
    if (ws) out[sheet.key] = readSheet(ws, sheet);
  }
  if (!out.clients.length && !out.cases.length)
    throw new ImportFileError(
      'The Clients and Cases sheets are empty. Fill in at least one row under the headers.',
    );
  return out;
}

async function checkZip(file: Buffer) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new ImportFileError('Upload the template as an Excel workbook (.xlsx).');
  }
  let total = 0;
  zip.forEach((_, entry) => {
    total +=
      (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
  });
  if (total > MAX_UNPACKED_BYTES)
    throw new ImportFileError('This file is too large to import. Split it into smaller files.');
  if (!zip.file('xl/workbook.xml'))
    throw new ImportFileError('Upload the template as an Excel workbook (.xlsx).');
}

function readSheet(ws: ExcelJS.Worksheet, sheet: TemplateSheet): SheetRow[] {
  // Header text → column key, whatever the order.
  const byHeader = new Map(sheet.columns.map((c) => [cleanUp(c.header), c.key]));
  const colKey = new Map<number, string>();
  ws.getRow(1).eachCell((cell, col) => {
    const key = byHeader.get(cleanUp(text(cell.value)));
    if (key && ![...colKey.values()].includes(key)) colKey.set(col, key);
  });
  const missing = sheet.columns.filter(
    (c) => c.required === 'yes' && ![...colKey.values()].includes(c.key),
  );
  if (missing.length && ws.actualRowCount > 1)
    throw new ImportFileError(
      `The ${sheet.name} sheet has no “${missing[0]!.header}” column. Keep the template’s header row as it is.`,
    );

  const rows: SheetRow[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const cells: Record<string, CellValue> = {};
    r.eachCell({ includeEmpty: false }, (cell, col) => {
      const key = colKey.get(col);
      if (!key) return;
      const v = value(cell.value);
      if (v !== '') cells[key] = v;
    });
    if (!Object.keys(cells).length) return;
    rows.push({ row: n, cells });
    if (rows.length > IMPORT_MAX_ROWS)
      throw new ImportFileError(
        `The ${sheet.name} sheet has more than ${IMPORT_MAX_ROWS.toLocaleString('en-NG')} rows. Split it into smaller files.`,
      );
  });
  return rows;
}

/** A cell's value: dates stay dates, everything else becomes trimmed text. */
function value(v: ExcelJS.CellValue): CellValue {
  if (v instanceof Date) return v;
  if (v && typeof v === 'object' && 'result' in v) {
    const r = (v as ExcelJS.CellFormulaValue).result;
    return r instanceof Date ? r : text(r as ExcelJS.CellValue);
  }
  return text(v);
}

function text(v: ExcelJS.CellValue | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('richText' in v)
      return v.richText
        .map((t) => t.text)
        .join('')
        .trim();
    if ('text' in v && typeof v.text === 'string') return v.text.trim();
    if ('error' in v) return '';
  }
  return '';
}
