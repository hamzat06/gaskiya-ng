import { TEMPLATE_SHEETS } from '@gaskiya/shared';
import ExcelJS from 'exceljs';

type Rows = Record<string, string | Date | number>[];

/** A filled-in import template: rows by column key, on the template's sheets and headers. */
export async function importFile(sheets: { clients?: Rows; cases?: Rows; parties?: Rows }) {
  const wb = new ExcelJS.Workbook();
  for (const s of TEMPLATE_SHEETS) {
    const ws = wb.addWorksheet(s.name);
    ws.addRow(s.columns.map((c) => c.header));
    for (const r of sheets[s.key] ?? []) ws.addRow(s.columns.map((c) => r[c.key] ?? null));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Reads a downloaded workbook. */
export async function readXlsx(body: unknown) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(body as ArrayBuffer);
  return wb;
}

/** A sheet's rows as arrays of text (header first). */
export function sheetRows(wb: ExcelJS.Workbook, name: string): string[][] {
  const out: string[][] = [];
  wb.getWorksheet(name)?.eachRow((r) => {
    out.push(
      (r.values as unknown[])
        .slice(1)
        .map((v) =>
          v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? '' : String(v),
        ),
    );
  });
  return out;
}
