'use client';
import {
  AGE_BUCKET_LABEL,
  type CasesAnalytics,
  formatAmount,
  formatMonth,
  type HearingsAnalytics,
  type MoneyAnalytics,
  type Period,
  type WorkloadAnalytics,
} from '@gaskiya/shared';
import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import {
  AGE_COLOURS,
  ChartCard,
  ColumnChart,
  FiguresTable,
  Legend,
  RankList,
  RateChart,
  SERIES,
} from './charts';
import { casesLink, hearingsLink, invoicesLink, monthInPeriod } from './links';

const SHORT_MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const DAY_MONTH_YEAR = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const at = (key: string) => new Date(`${key}T12:00:00Z`);
/** "Jul" from "2026-07". */
const shortMonth = (m: string) => SHORT_MONTH.format(at(`${m}-01`));
/** "1 Jul – 29 Dec 2026" (the year once when both dates share it). */
export function rangeText({ from, to }: Period) {
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (from === to) return DAY_MONTH_YEAR.format(at(from));
  return `${(sameYear ? DAY_MONTH : DAY_MONTH_YEAR).format(at(from))} – ${DAY_MONTH_YEAR.format(at(to))}`;
}
/** "₦14.2m", "₦250k", "₦900": for axes and labels; tooltips and tables use the exact amount. */
export function nairaShort(kobo: number) {
  const n = kobo / 100;
  if (Math.abs(n) >= 1e6) return `₦${(n / 1e6).toFixed(1).replace(/\.0$/, '')}m`;
  if (Math.abs(n) >= 1e3) return `₦${Math.round(n / 1e3)}k`;
  return `₦${Math.round(n)}`;
}
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);
const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`;

type Better = 'up' | 'down' | 'neutral';

/** The change against the previous period, in words and an arrow, not colour alone. */
function Change({
  now,
  before,
  better,
  money,
  unit = '',
}: {
  now: number;
  before: number;
  better: Better;
  money?: boolean;
  unit?: string;
}) {
  const d = now - before;
  const shown = money
    ? before
      ? `${Math.abs(Math.round((d / before) * 100))}%`
      : nairaShort(Math.abs(d))
    : `${Math.abs(d).toLocaleString('en-NG')}${unit}`;
  const tone =
    d === 0 || better === 'neutral'
      ? 'bg-[#EFECE4] text-muted-foreground'
      : d > 0 === (better === 'up')
        ? 'bg-success-bg text-success-fg'
        : 'bg-warning-bg text-warning-fg';
  return (
    <span className={cn('mr-1 inline-block rounded-full px-2 py-px font-medium', tone)}>
      {d === 0 ? 'No change' : `${d > 0 ? '▲ Up' : '▼ Down'} ${shown}`}
    </span>
  );
}

function Tile({
  label,
  value,
  detail,
  href,
  money,
}: {
  label: string;
  value: React.ReactNode;
  detail: React.ReactNode;
  href?: string;
  money?: boolean;
}) {
  const body = (
    <>
      <span className="block text-[0.8125rem] text-muted-foreground">{label}</span>
      <span
        className={cn(
          'mt-1 block font-display font-semibold text-evergreen tabular-nums',
          money ? 'text-lg sm:text-[1.375rem]' : 'text-2xl sm:text-[1.75rem]',
        )}
      >
        {value}
      </span>
      <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">{detail}</span>
    </>
  );
  const cls = 'block min-w-0 rounded-xl border border-border bg-card p-3.5 shadow-card sm:p-4';
  return href ? (
    <Link
      href={href}
      className={cn(
        cls,
        'transition hover:border-emerald-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20 pt-8">
      <h2 id={`${id}-title`} className="font-display text-[1.375rem] font-semibold text-evergreen">
        {title}
      </h2>
      <p className="mt-1 mb-4 max-w-3xl text-[0.8125rem] text-muted-foreground">{note}</p>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

const tiles = 'grid grid-cols-2 gap-3 xl:grid-cols-4';
const vsPrevious = (n: string) => <> vs previous period ({n})</>;

/** "7.4 months" or "45 days". */
function duration(days: number) {
  return days >= 60
    ? `${(days / 30.44).toFixed(1)} months`
    : plural(Math.round(days), 'day', 'days');
}

export function CasesSection({ data, linked = true }: { data: CasesAnalytics; linked?: boolean }) {
  const p = data.period;
  const months = data.months.map((m) => m.month);
  const href = <T,>(f: () => T) => (linked ? f() : undefined);
  const excluded = [
    'imported cases',
    ...(data.closedEstimated
      ? [`${plural(data.closedEstimated, 'case', 'cases')} whose closing date is estimated`]
      : []),
  ];
  return (
    <Section
      id="cases"
      title="Cases"
      note={
        <>
          New cases are cases opened in Gaskiya.
          {data.imported
            ? ` The ${plural(data.imported, 'case', 'cases')} imported from Excel in this period aren’t counted as new.`
            : ''}
        </>
      }
    >
      <div className={tiles}>
        <Tile
          label="New cases"
          value={data.opened}
          href={href(() => casesLink.opened(p))}
          detail={
            <>
              <Change now={data.opened} before={data.previousOpened} better="up" />
              {vsPrevious(String(data.previousOpened))}
            </>
          }
        />
        <Tile
          label="Closed"
          value={data.closed}
          href={href(() => casesLink.closed(p))}
          detail={
            <>
              <Change now={data.closed} before={data.previousClosed} better="neutral" />
              {vsPrevious(String(data.previousClosed))}
            </>
          }
        />
        <Tile
          label="Open now"
          value={data.openNow}
          href={href(() => casesLink.openNow())}
          detail={`${data.openAtStart} open on ${rangeText({ from: p.from, to: p.from })}`}
        />
        <Tile
          label="Average time to close"
          value={data.averageDaysToClose === null ? '—' : duration(data.averageDaysToClose)}
          detail={
            data.averageDaysToClose === null
              ? `No case closed in this period has a known opening and closing date. Leaves out ${excluded.join(' and ')}.`
              : `${plural(data.averageBasis, 'case', 'cases')} closed in this period. Leaves out ${excluded.join(' and ')}.`
          }
        />
      </div>

      <ChartCard
        title="New and closed cases per month"
        hint={linked ? 'Click a column to see its cases.' : undefined}
        legend={
          <Legend
            items={[
              { name: 'New', colour: SERIES.first },
              { name: 'Closed', colour: SERIES.second },
            ]}
          />
        }
        table={
          <FiguresTable
            head={['Month', 'New', 'Closed']}
            rows={data.months.map((m) => ({
              key: m.month,
              cells: [formatMonth(m.month), m.opened, m.closed],
            }))}
          />
        }
      >
        <ColumnChart
          label="New and closed cases per month"
          categories={months.map(shortMonth)}
          fullCategories={months.map(formatMonth)}
          series={[
            {
              name: 'New',
              colour: SERIES.first,
              values: data.months.map((m) => m.opened),
              href: linked ? (i) => casesLink.opened(monthInPeriod(months[i]!, p)) : undefined,
            },
            {
              name: 'Closed',
              colour: SERIES.second,
              values: data.months.map((m) => m.closed),
              href: linked ? (i) => casesLink.closed(monthInPeriod(months[i]!, p)) : undefined,
            },
          ]}
        />
      </ChartCard>

      <div className="grid gap-3 xl:grid-cols-3">
        <ChartCard title="By case type" hint="Open at any time in the period">
          <RankList
            label="Cases by type"
            empty="No cases in this period."
            rows={data.byType.map((r) => ({
              key: r.id,
              name: r.name,
              value: r.count,
              href: href(() => casesLink.active(p, { caseType: r.id })),
            }))}
          />
        </ChartCard>
        <ChartCard title="By court" hint="Open at any time in the period">
          <RankList
            label="Cases by court"
            empty="No cases in this period."
            rows={data.byCourt.map((r) => ({
              key: r.id ?? 'none',
              name: r.name,
              value: r.count,
              href:
                r.id && r.id !== 'OTHER'
                  ? href(() => casesLink.active(p, { courtId: r.id }))
                  : null,
            }))}
          />
        </ChartCard>
        <ChartCard title="By lawyer" hint="A case with two lawyers counts for both">
          <RankList
            label="Cases by lawyer"
            empty="No cases in this period."
            rows={data.byLawyer.map((r) => ({
              key: r.id ?? 'none',
              name: r.name,
              value: r.count,
              href: href(() =>
                casesLink.active(p, r.id ? { assigneeId: r.id } : { unassigned: '1' }),
              ),
            }))}
          />
        </ChartCard>
      </div>
    </Section>
  );
}

export function HearingsSection({
  data,
  today,
  linked = true,
}: {
  data: HearingsAnalytics;
  today: string;
  linked?: boolean;
}) {
  const p = data.period;
  const months = data.months.map((m) => m.month);
  const href = <T,>(f: () => T) => (linked ? f() : undefined);
  const rate = pct(data.adjourned, data.withOutcome);
  const previousRate = pct(data.previousAdjourned, data.previousWithOutcome);
  return (
    <Section
      id="hearings"
      title="Hearings"
      note="Hearings on the list in the period. Cancelled hearings and cases in Trash are left out. “Adjourned” is a share of the hearings with an outcome recorded."
    >
      <div className={tiles}>
        <Tile
          label="Hearings"
          value={data.hearings}
          href={href(() => hearingsLink.inDates(p))}
          detail={
            <>
              <Change now={data.hearings} before={data.previousHearings} better="neutral" />
              {vsPrevious(String(data.previousHearings))}
            </>
          }
        />
        <Tile
          label="Adjourned"
          value={rate === null ? '—' : `${rate}%`}
          href={href(() => hearingsLink.inDates(p, { adjourned: '1' }))}
          detail={
            <>
              {rate !== null && previousRate !== null ? (
                <Change now={rate} before={previousRate} better="down" unit=" pts" />
              ) : null}
              {data.adjourned} of {data.withOutcome} with an outcome
              {previousRate !== null ? `; previous period ${previousRate}%` : ''}
            </>
          }
        />
        <Tile
          label="Outcomes still missing"
          value={data.missingNow}
          href={href(() => hearingsLink.missing())}
          detail={
            <>
              {data.missingNow ? (
                <span className="mr-1 inline-block rounded-full bg-warning-bg px-2 py-px font-medium text-warning-fg">
                  Needs attention
                </span>
              ) : null}
              Earlier hearings with no outcome, today
            </>
          }
        />
        <Tile
          label="Next 30 days"
          value={data.next30Days}
          href={href(() => hearingsLink.next30(today))}
          detail="On the list from today"
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard
          title="Hearings per month"
          hint={linked ? 'Click a month to see its hearings.' : undefined}
          table={
            <FiguresTable
              head={['Month', 'Hearings', 'With an outcome', 'Adjourned']}
              rows={data.months.map((m) => ({
                key: m.month,
                cells: [
                  formatMonth(m.month),
                  m.hearings,
                  m.withOutcome,
                  m.withOutcome ? `${m.adjourned} (${pct(m.adjourned, m.withOutcome)}%)` : '0',
                ],
              }))}
            />
          }
        >
          <ColumnChart
            label="Hearings per month"
            categories={months.map(shortMonth)}
            fullCategories={months.map(formatMonth)}
            height={200}
            series={[
              {
                name: 'Hearings',
                colour: SERIES.first,
                values: data.months.map((m) => m.hearings),
                href: linked
                  ? (i) => hearingsLink.inDates(monthInPeriod(months[i]!, p))
                  : undefined,
              },
            ]}
          />
        </ChartCard>
        <ChartCard
          title="Share adjourned, per month"
          hint="Of hearings with an outcome recorded"
          legend={
            <Legend
              items={[
                { name: 'This period', colour: SERIES.first },
                ...(previousRate !== null
                  ? [{ name: `Previous period: ${previousRate}%`, colour: '#8F897B', dashed: true }]
                  : []),
              ]}
            />
          }
          table={
            <FiguresTable
              head={['Month', 'Adjourned', 'With an outcome', 'Share']}
              rows={data.months.map((m) => ({
                key: m.month,
                cells: [
                  formatMonth(m.month),
                  m.adjourned,
                  m.withOutcome,
                  m.withOutcome ? `${pct(m.adjourned, m.withOutcome)}%` : '—',
                ],
              }))}
            />
          }
        >
          <RateChart
            label="Share of hearings adjourned per month"
            categories={months.map(shortMonth)}
            fullCategories={months.map(formatMonth)}
            values={data.months.map((m) =>
              m.withOutcome ? (m.adjourned / m.withOutcome) * 100 : null,
            )}
            previous={
              data.previousWithOutcome
                ? (data.previousAdjourned / data.previousWithOutcome) * 100
                : null
            }
            detail={(i) =>
              `${data.months[i]!.adjourned} of ${data.months[i]!.withOutcome} with an outcome`
            }
            href={
              linked
                ? (i) => hearingsLink.inDates(monthInPeriod(months[i]!, p), { adjourned: '1' })
                : undefined
            }
          />
        </ChartCard>
      </div>

      <ChartCard
        title="Busiest courts"
        hint={
          linked ? 'Hearings in the period. Click a court to see them.' : 'Hearings in the period'
        }
      >
        <RankList
          label="Busiest courts"
          empty="No hearings in this period."
          rows={data.busiestCourts.map((r) => ({
            key: r.id ?? 'none',
            name: r.name,
            value: r.count,
            href: r.id ? href(() => hearingsLink.inDates(p, { courtId: r.id })) : null,
          }))}
        />
      </ChartCard>
    </Section>
  );
}

function MiniBar({ value, max }: { value: number; max: number }) {
  return (
    <span className="flex items-center justify-end gap-2.5">
      <span
        aria-hidden
        className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-[#F0EDE5] sm:block sm:w-28"
      >
        <span
          className="block h-full bg-emerald-strong"
          style={{ width: `${max ? (value / max) * 100 : 0}%` }}
        />
      </span>
      {value}
    </span>
  );
}

export function WorkloadSection({ data }: { data: WorkloadAnalytics }) {
  const maxCases = Math.max(0, ...data.rows.map((r) => r.openCases));
  const maxHearings = Math.max(0, ...data.rows.map((r) => r.hearingsNext30Days));
  const num = 'px-2 py-2.5 text-right tabular-nums';
  return (
    <Section
      id="workload"
      title="Workload"
      note={`As of today (${rangeText({ from: data.asOf, to: data.asOf })}), not the period above.`}
    >
      <Card className="overflow-x-auto p-2 sm:p-3">
        <table className="w-full text-sm">
          <caption className="sr-only">Each lawyer’s open cases and hearings</caption>
          <thead>
            <tr className="border-b border-border text-left text-[0.8125rem] text-muted-foreground">
              <th scope="col" className="px-2 py-2 font-medium">
                Lawyer
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Open cases
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Hearings, next 30 days
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Outcomes missing
              </th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id ?? 'none'} className="border-b border-[#EEEAE0] last:border-0">
                <th scope="row" className="px-2 py-2.5 text-left font-normal">
                  <Link
                    href={casesLink.lawyerOpen(r.id)}
                    className="text-emerald-strong hover:underline"
                  >
                    {r.name}
                  </Link>
                </th>
                <td className={num}>
                  <MiniBar value={r.openCases} max={maxCases} />
                </td>
                <td className={num}>
                  {r.id ? (
                    <Link href={hearingsLink.next30(data.asOf, r.id)} className="hover:underline">
                      <MiniBar value={r.hearingsNext30Days} max={maxHearings} />
                    </Link>
                  ) : (
                    <MiniBar value={r.hearingsNext30Days} max={maxHearings} />
                  )}
                </td>
                <td className={num}>
                  {r.missingOutcomes && r.id ? (
                    <Link
                      href={hearingsLink.missing(r.id)}
                      className="inline-block rounded-full bg-warning-bg px-2 py-px font-medium text-warning-fg hover:underline"
                    >
                      {r.missingOutcomes}
                      <span className="sr-only"> missing, needs attention</span>
                    </Link>
                  ) : (
                    r.missingOutcomes
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.rows.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No lawyers or open cases yet.
          </p>
        ) : null}
      </Card>
    </Section>
  );
}

export function MoneySection({ data }: { data: MoneyAnalytics }) {
  const p = data.period;
  const months = data.months.map((m) => m.month);
  const ageTotal = data.ageing.reduce((s, a) => s + a.kobo, 0);
  const settled = pct(data.settledKobo, data.billedKobo);
  return (
    <Section
      id="money"
      title="Money"
      note="Billed: sent invoices by issue date, VAT included; drafts and cancelled invoices are left out. Received: cash by the day it came in; reversed payments are left out and withholding tax is shown on its own. Outstanding is today’s balance after cash and withholding tax."
    >
      <div className={tiles}>
        <Tile
          money
          label="Billed"
          value={formatAmount(data.billedKobo)}
          href={invoicesLink.issued(p)}
          detail={
            <>
              <Change now={data.billedKobo} before={data.previousBilledKobo} better="up" money />
              vs previous period. {plural(data.invoicesIssued, 'invoice', 'invoices')}; VAT{' '}
              {formatAmount(data.billedVatKobo)}
            </>
          }
        />
        <Tile
          money
          label="Received (cash)"
          value={formatAmount(data.receivedKobo)}
          href={invoicesLink.paid(p)}
          detail={
            <>
              <Change
                now={data.receivedKobo}
                before={data.previousReceivedKobo}
                better="up"
                money
              />
              vs previous period. Withholding tax deducted: {formatAmount(data.withheldKobo)}
            </>
          }
        />
        <Tile
          money
          label="Outstanding now"
          value={formatAmount(data.outstandingKobo)}
          href={invoicesLink.outstanding()}
          detail={`${plural(data.outstandingCount, 'invoice', 'invoices')} · ${data.overdueCount} overdue`}
        />
        <Tile
          label="Settled so far"
          value={settled === null ? '—' : `${settled}%`}
          href={invoicesLink.issued(p)}
          detail={`Of the invoices issued in this period, the share of their total settled by today (cash and withholding tax): ${formatAmount(data.settledKobo)} of ${formatAmount(data.billedKobo)}.`}
        />
      </div>

      <ChartCard
        title="Billed and received per month"
        hint="Click a column to see its invoices. Received is cash; withholding tax is in the table."
        legend={
          <Legend
            items={[
              { name: 'Billed', colour: SERIES.first },
              { name: 'Received (cash)', colour: SERIES.second },
            ]}
          />
        }
        table={
          <FiguresTable
            head={['Month', 'Billed', 'Received (cash)', 'Withholding tax']}
            rows={data.months.map((m) => ({
              key: m.month,
              cells: [
                formatMonth(m.month),
                formatAmount(m.billedKobo),
                formatAmount(m.receivedKobo),
                formatAmount(m.withheldKobo),
              ],
            }))}
          />
        }
      >
        <ColumnChart
          label="Billed and received per month"
          categories={months.map(shortMonth)}
          fullCategories={months.map(formatMonth)}
          format={nairaShort}
          formatFull={formatAmount}
          whole={false}
          height={240}
          series={[
            {
              name: 'Billed',
              colour: SERIES.first,
              values: data.months.map((m) => m.billedKobo),
              href: (i) => invoicesLink.issued(monthInPeriod(months[i]!, p)),
            },
            {
              name: 'Received (cash)',
              colour: SERIES.second,
              values: data.months.map((m) => m.receivedKobo),
              href: (i) => invoicesLink.paid(monthInPeriod(months[i]!, p)),
            },
          ]}
        />
      </ChartCard>

      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard
          title="Outstanding by age"
          hint="Unpaid balances today, by days past the due date"
        >
          {ageTotal ? (
            <div aria-hidden className="mb-3 flex h-11 gap-0.5 overflow-hidden rounded-md">
              {data.ageing.map((a, i) =>
                a.kobo ? (
                  <div
                    key={a.bucket}
                    className={cn(
                      'flex min-w-0 items-center justify-center text-xs font-semibold',
                      i <= 2 ? 'text-foreground' : 'text-white',
                    )}
                    style={{ flex: a.kobo, background: AGE_COLOURS[i] }}
                  >
                    {a.kobo / ageTotal >= 0.08 ? `${Math.round((a.kobo / ageTotal) * 100)}%` : ''}
                  </div>
                ) : null,
              )}
            </div>
          ) : null}
          <ul aria-label="Outstanding by age">
            {data.ageing.map((a, i) => (
              <li key={a.bucket} className="border-b border-[#EEEAE0] last:border-0">
                <Link
                  href={invoicesLink.age(a.bucket)}
                  className="flex items-center justify-between gap-3 rounded-md px-1.5 py-2 text-sm hover:bg-[#F4F1E9] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-[2px]"
                      style={{ background: AGE_COLOURS[i] }}
                    />
                    <span className="flex min-w-0 flex-col sm:flex-row sm:items-baseline sm:gap-2">
                      <span>{AGE_BUCKET_LABEL[a.bucket]}</span>
                      <span className="text-xs text-muted-foreground">
                        {plural(a.count, 'invoice', 'invoices')}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {formatAmount(a.kobo)}
                    {ageTotal ? (
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        {Math.round((a.kobo / ageTotal) * 100)}%
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </ChartCard>
        <ChartCard
          title="Top 10 clients by amount billed"
          hint="In the period. Click a client to see their invoices."
          table={
            <FiguresTable
              head={['Client', 'Billed in the period', 'Outstanding today']}
              rows={data.topClients.map((c) => ({
                key: c.id,
                href: invoicesLink.issued(p, { clientId: c.id }),
                cells: [c.name, formatAmount(c.billedKobo), formatAmount(c.outstandingKobo)],
              }))}
            />
          }
        >
          <RankList
            label="Top clients by amount billed"
            empty="No invoices sent in this period."
            rows={data.topClients.map((c) => ({
              key: c.id,
              name: c.name,
              value: c.billedKobo,
              display: nairaShort(c.billedKobo),
              href: invoicesLink.issued(p, { clientId: c.id }),
            }))}
          />
        </ChartCard>
      </div>
    </Section>
  );
}
