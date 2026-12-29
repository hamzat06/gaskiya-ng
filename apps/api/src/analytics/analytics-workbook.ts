import {
  AGE_BUCKET_LABEL,
  type CasesAnalytics,
  formatDate,
  type HearingsAnalytics,
  type MoneyAnalytics,
  type WorkloadAnalytics,
} from '@gaskiya/shared';
import { buildWorkbook, type SheetSpec } from '../exports/build-workbook.js';

type Cell = string | number | null;

export interface AnalyticsFigures {
  period: { from: string; to: string };
  previous: { from: string; to: string };
  cases?: CasesAnalytics;
  hearings?: HearingsAnalytics;
  workload?: WorkloadAnalytics;
  money?: MoneyAnalytics;
}

const MONTH = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
/** "2026-07" → "Jul 2026". */
const monthLabel = (m: string) => MONTH.format(new Date(`${m}-01T00:00:00Z`));
const day = (key: string) => formatDate(`${key}T12:00:00Z`);
const naira = (kobo: number) => kobo / 100;
const percent = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 1000) / 10 : null;

/** A sheet from rows already worked out (Analytics figures are small). */
function sheet(name: string, columns: SheetSpec['columns'], rows: Cell[][]): SheetSpec {
  return {
    name,
    columns,
    count: async () => rows.length,
    rows: async (skip, take) => rows.slice(skip, skip + take),
  };
}

const measure = (money = false): SheetSpec['columns'] => [
  { header: 'Measure', width: 44 },
  { header: 'This period', width: 18, type: money ? 'money' : 'number' },
  { header: 'Previous period', width: 18, type: money ? 'money' : 'number' },
];

/**
 * The figures behind the Analytics charts, one sheet per table, values only (no formulas). Only
 * the sections the person may see are passed in.
 */
export async function analyticsWorkbook(f: AnalyticsFigures): Promise<Buffer> {
  const sheets: SheetSpec[] = [
    sheet(
      'Period',
      [
        { header: 'Gaskiya Analytics', width: 34 },
        { header: '', width: 60 },
      ],
      [
        ['Period', `${day(f.period.from)} to ${day(f.period.to)}`],
        ['Compared with', `${day(f.previous.from)} to ${day(f.previous.to)}`],
        ['Months', 'Lagos time'],
        [
          'Money',
          'Naira. Billed: sent invoices by issue date, VAT included; drafts and cancelled left out.',
        ],
        [
          '',
          'Received: cash by the day it came in, reversed payments left out. Withholding tax is shown on its own.',
        ],
        ['', 'Outstanding: today, total less cash and withholding tax recorded.'],
      ],
    ),
  ];

  if (f.cases) {
    const c = f.cases;
    sheets.push(
      sheet('Cases', measure(), [
        ['New cases (opened in Gaskiya)', c.opened, c.previousOpened],
        ['Closed', c.closed, c.previousClosed],
        ['Closed with an estimated closing date', c.closedEstimated, null],
        ['Imported from Excel (not counted as new)', c.imported, null],
        ['Open at the start of the period', c.openAtStart, null],
        ['Open today', c.openNow, null],
        ['Average days to close', c.averageDaysToClose, null],
        ['Cases in that average', c.averageBasis, null],
      ]),
      sheet(
        'Cases per month',
        [
          { header: 'Month', width: 12 },
          { header: 'New', width: 10, type: 'number' },
          { header: 'Closed', width: 10, type: 'number' },
        ],
        c.months.map((m) => [monthLabel(m.month), m.opened, m.closed]),
      ),
      ...(['byType', 'byCourt', 'byLawyer'] as const).map((k) =>
        sheet(
          { byType: 'Cases by type', byCourt: 'Cases by court', byLawyer: 'Cases by lawyer' }[k],
          [
            { header: { byType: 'Case type', byCourt: 'Court', byLawyer: 'Lawyer' }[k], width: 44 },
            { header: 'Open in the period', width: 18, type: 'number' },
          ],
          c[k].map((r) => [r.name, r.count]),
        ),
      ),
    );
  }

  if (f.hearings) {
    const h = f.hearings;
    sheets.push(
      sheet('Hearings', measure(), [
        ['Hearings', h.hearings, h.previousHearings],
        ['With an outcome', h.withOutcome, h.previousWithOutcome],
        ['Adjourned', h.adjourned, h.previousAdjourned],
        [
          'Adjourned (% of those with an outcome)',
          percent(h.adjourned, h.withOutcome),
          percent(h.previousAdjourned, h.previousWithOutcome),
        ],
        ['Outcomes still missing (today)', h.missingNow, null],
        ['Hearings in the next 30 days (today)', h.next30Days, null],
      ]),
      sheet(
        'Hearings per month',
        [
          { header: 'Month', width: 12 },
          { header: 'Hearings', width: 10, type: 'number' },
          { header: 'With an outcome', width: 16, type: 'number' },
          { header: 'Adjourned', width: 11, type: 'number' },
          { header: 'Adjourned (%)', width: 14, type: 'number' },
        ],
        h.months.map((m) => [
          monthLabel(m.month),
          m.hearings,
          m.withOutcome,
          m.adjourned,
          percent(m.adjourned, m.withOutcome),
        ]),
      ),
      sheet(
        'Busiest courts',
        [
          { header: 'Court', width: 44 },
          { header: 'Hearings', width: 10, type: 'number' },
        ],
        h.busiestCourts.map((r) => [r.name, r.count]),
      ),
    );
  }

  if (f.workload) {
    sheets.push(
      sheet(
        'Workload',
        [
          { header: `Lawyer (as of ${day(f.workload.asOf)})`, width: 34 },
          { header: 'Open cases', width: 12, type: 'number' },
          { header: 'Hearings, next 30 days', width: 22, type: 'number' },
          { header: 'Outcomes missing', width: 18, type: 'number' },
        ],
        f.workload.rows.map((r) => [r.name, r.openCases, r.hearingsNext30Days, r.missingOutcomes]),
      ),
    );
  }

  if (f.money) {
    const m = f.money;
    sheets.push(
      sheet('Money', measure(true), [
        ['Billed (VAT included)', naira(m.billedKobo), naira(m.previousBilledKobo)],
        ['VAT on those invoices', naira(m.billedVatKobo), null],
        ['Received (cash)', naira(m.receivedKobo), naira(m.previousReceivedKobo)],
        ['Withholding tax deducted', naira(m.withheldKobo), null],
        ['Settled so far, of the invoices issued in the period', naira(m.settledKobo), null],
        ['Outstanding today', naira(m.outstandingKobo), null],
      ]),
      sheet(
        'Money per month',
        [
          { header: 'Month', width: 12 },
          { header: 'Billed', width: 16, type: 'money' },
          { header: 'Received (cash)', width: 16, type: 'money' },
          { header: 'Withholding tax', width: 16, type: 'money' },
        ],
        m.months.map((x) => [
          monthLabel(x.month),
          naira(x.billedKobo),
          naira(x.receivedKobo),
          naira(x.withheldKobo),
        ]),
      ),
      sheet(
        'Outstanding by age',
        [
          { header: 'Days past the due date (today)', width: 30 },
          { header: 'Invoices', width: 10, type: 'number' },
          { header: 'Outstanding', width: 18, type: 'money' },
        ],
        m.ageing.map((a) => [AGE_BUCKET_LABEL[a.bucket], a.count, naira(a.kobo)]),
      ),
      sheet(
        'Top clients',
        [
          { header: 'Client', width: 40 },
          { header: 'Billed in the period', width: 20, type: 'money' },
          { header: 'Outstanding today', width: 20, type: 'money' },
        ],
        m.topClients.map((c) => [c.name, naira(c.billedKobo), naira(c.outstandingKobo)]),
      ),
    );
  }

  const { file } = await buildWorkbook(sheets, async () => {});
  return file;
}
