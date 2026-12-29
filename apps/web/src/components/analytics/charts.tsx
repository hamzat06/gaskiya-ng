'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * Charts for Analytics, drawn in the browser from our own API (no outside chart service). Every
 * mark can be reached by keyboard, shows its figures on hover or focus, and opens the list
 * behind it; each card also shows its figures as a table.
 */

/** Colours checked for colour-blind readers (dataviz validator): two series and the age ramp. */
export const SERIES = { first: '#047857', second: '#D97706' } as const;
export const AGE_COLOURS = ['#C9C4B6', '#E8A54A', '#D97706', '#B45309', '#8A3A0C'] as const;
const GRID = '#EEEAE0';
const AXIS_TEXT = '#5D6762';
const INK = '#14201C';
const PREVIOUS = '#8F897B';

/** Approximate width of 11px Inter text (digits and short words). */
const textWidth = (s: string) => s.length * 6.6;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

/** A rounded top for the axis: steps of 1, 2, 2.5 or 5 × 10ⁿ, about three of them. */
function niceScale(max: number, whole: boolean) {
  if (max <= 0) return { top: whole ? 3 : 1, step: whole ? 1 : 0.5 };
  const raw = max / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  if (whole) step = Math.max(1, Math.ceil(step));
  return { top: step * Math.ceil(max / step), step };
}

/** Opens a list from an SVG mark: Enter or Space, as a link would. */
function markProps(href: string | undefined, label: string, go: (h: string) => void) {
  if (!href) return { 'aria-label': label, role: 'img' as const, tabIndex: 0 };
  return {
    role: 'link' as const,
    tabIndex: 0,
    'aria-label': `${label}. Open the list.`,
    style: { cursor: 'pointer' },
    onClick: () => go(href),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go(href);
      }
    },
  };
}

function Tooltip({
  x,
  y,
  width,
  children,
}: {
  x: number;
  y: number;
  width: number;
  children: React.ReactNode;
}) {
  // Kept inside the chart: flips left near the right edge.
  const left = Math.min(Math.max(x, 8), width - 8);
  const flip = left > width / 2;
  return (
    <div
      role="presentation"
      className="pointer-events-none absolute z-10 rounded-md bg-evergreen px-2.5 py-2 text-xs whitespace-nowrap text-white shadow-lift"
      style={{
        left,
        top: Math.max(0, y),
        transform: `translate(${flip ? 'calc(-100% - 10px)' : '10px'}, -50%)`,
      }}
    >
      {children}
    </div>
  );
}

export interface ColumnSeries {
  name: string;
  colour: string;
  values: number[];
  /** The list behind one column. */
  href?: (i: number) => string;
}

/**
 * Grouped columns on one axis. Only the latest group carries value labels; two labels that
 * would touch are stacked above the taller column with a colour key, and dropped when even that
 * doesn't fit (the tooltip and the table still give them).
 */
export function ColumnChart({
  label,
  categories,
  fullCategories,
  series,
  format = (v) => String(v),
  formatFull = format,
  whole = true,
  height = 220,
}: {
  label: string;
  categories: string[];
  fullCategories: string[];
  series: ColumnSeries[];
  format?: (v: number) => string;
  formatFull?: (v: number) => string;
  whole?: boolean;
  height?: number;
}) {
  const router = useRouter();
  const { ref, width } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const n = categories.length;
  const k = series.length;
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const { top, step } = niceScale(max, whole);
  const ticks = [0, step, 2 * step, 3 * step].filter((t) => t <= top + 1e-9);
  if (ticks.at(-1)! < top) ticks.push(top);

  const L = Math.max(28, ...ticks.map((t) => textWidth(format(t)) + 10));
  const R = 4;
  const B = 22;
  const gw = width ? (width - L - R) / Math.max(1, n) : 0;
  const bw = Math.max(3, Math.min(24, (gw - 12) / k - 2));

  // Latest-group labels: side by side, stacked, or none.
  const last = n - 1;
  const lastLabels = series.map((s) => format(s.values[last] ?? 0));
  const widest = Math.max(...lastLabels.map(textWidth));
  // Room above the plot for the stacked labels, so they never clip.
  const T = 6 + 14 * k;
  const plotH = height - T - B;
  const y = (v: number) => T + plotH * (1 - v / top);
  // Side by side only when neighbouring labels clear each other whatever their heights (a label
  // wider than its column can also cross the next column); otherwise stacked.
  const sideFits = lastLabels.every(
    (l, j) => j === 0 || (textWidth(lastLabels[j - 1]!) + textWidth(l)) / 2 + 4 <= bw + 2,
  );
  let labelMode: 'side' | 'stack' | 'none' = k === 1 || sideFits ? 'side' : 'stack';
  if (labelMode === 'stack' && widest + 12 > gw - 2) labelMode = 'none';
  if (labelMode === 'side' && widest > gw - 2) labelMode = 'none';
  const everyOther = gw < 24;

  const groupX = (i: number) => L + i * gw;
  const barX = (i: number, j: number) => groupX(i) + (gw - k * (bw + 2) + 2) / 2 + j * (bw + 2);

  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {width ? (
        <svg width={width} height={height} role="group" aria-label={label} className="block">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={width - R} y1={y(t)} y2={y(t)} stroke={GRID} />
              <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
                {format(t)}
              </text>
            </g>
          ))}
          {categories.map((c, i) => (
            <g key={c + i}>
              {hover === i ? (
                <rect x={groupX(i)} y={T} width={gw} height={plotH} fill="#047857" opacity={0.06} />
              ) : null}
              {series.map((s, j) => {
                const v = s.values[i] ?? 0;
                const x = barX(i, j);
                const h = y(0) - y(v);
                const r = Math.min(3, h, bw / 2);
                return v > 0 ? (
                  <path
                    key={s.name}
                    d={`M${x},${y(0)} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z`}
                    fill={s.colour}
                    pointerEvents="none"
                  />
                ) : null;
              })}
              {!everyOther || i % 2 === (n - 1) % 2 ? (
                <text
                  x={groupX(i) + gw / 2}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize={11}
                  fill={AXIS_TEXT}
                >
                  {c}
                </text>
              ) : null}
              {/* One target per column, the full height of the plot: easier to hit than the bar. */}
              {series.map((s, j) => (
                <rect
                  key={`hit-${s.name}`}
                  x={groupX(i) + (j * gw) / k}
                  y={T}
                  width={gw / k}
                  height={plotH + B}
                  fill="transparent"
                  className="outline-none focus-visible:stroke-emerald-strong focus-visible:stroke-2"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  {...markProps(
                    s.href?.(i),
                    `${s.name}, ${fullCategories[i]}: ${formatFull(s.values[i] ?? 0)}`,
                    (h) => router.push(h),
                  )}
                />
              ))}
            </g>
          ))}
          {n > 0 && labelMode === 'side'
            ? series.map((s, j) => (
                <text
                  key={`v-${s.name}`}
                  x={barX(last, j) + bw / 2}
                  y={y(s.values[last] ?? 0) - 5}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={500}
                  fill={INK}
                  pointerEvents="none"
                >
                  {lastLabels[j]}
                </text>
              ))
            : null}
          {n > 0 && labelMode === 'stack'
            ? (() => {
                const tallest = Math.max(...series.map((s) => s.values[last] ?? 0));
                const cx = groupX(last) + gw / 2;
                const blockW = widest + 12;
                const x0 = Math.min(cx - blockW / 2, width - R - blockW);
                return series.map((s, j) => {
                  const ly = y(tallest) - 6 - (k - 1 - j) * 14;
                  return (
                    <g key={`v-${s.name}`} pointerEvents="none">
                      <rect x={x0} y={ly - 8} width={8} height={8} rx={2} fill={s.colour} />
                      <text x={x0 + 12} y={ly} fontSize={11} fontWeight={500} fill={INK}>
                        {lastLabels[j]}
                      </text>
                    </g>
                  );
                });
              })()
            : null}
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {hover !== null && width ? (
        <Tooltip x={groupX(hover) + gw / 2} y={T + 24} width={width}>
          <p className="font-semibold">{fullCategories[hover]}</p>
          {series.map((s) => (
            <p key={s.name} className="mt-0.5 flex items-center gap-1.5 tabular-nums">
              <span
                className="inline-block size-2 rounded-[2px]"
                style={{ background: s.colour }}
              />
              {s.name}: {formatFull(s.values[hover] ?? 0)}
            </p>
          ))}
          {series.some((s) => s.href) ? (
            <p className="mt-1 text-white/70">Click a column to see the list</p>
          ) : null}
        </Tooltip>
      ) : null}
    </div>
  );
}

/**
 * One rate per category (adjourned share), on an axis fitted to the figures with some room above
 * and below. The previous period is a dashed line, named in the legend, not on the chart.
 */
export function RateChart({
  label,
  categories,
  fullCategories,
  values,
  previous,
  detail,
  href,
  height = 190,
}: {
  label: string;
  categories: string[];
  fullCategories: string[];
  /** Percent, 0–100; null where there's nothing to rate. */
  values: (number | null)[];
  previous: number | null;
  detail: (i: number) => string;
  href?: (i: number) => string;
  height?: number;
}) {
  const router = useRouter();
  const { ref, width } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const known = values.filter((v): v is number => v !== null);
  const all = previous === null ? known : [...known, previous];
  let lo = all.length ? Math.max(0, Math.floor((Math.min(...all) - 8) / 10) * 10) : 0;
  let hi = all.length ? Math.min(100, Math.ceil((Math.max(...all) + 8) / 10) * 10) : 100;
  if (hi - lo < 20) {
    if (hi + 10 <= 100) hi += 10;
    if (hi - lo < 20) lo = Math.max(0, lo - 10);
  }
  const mid = Math.round((lo + hi) / 2 / 5) * 5;
  const ticks = [lo, mid, hi];

  const L = 40;
  const R = 8;
  const T = 18;
  const B = 22;
  const n = categories.length;
  const gw = width ? (width - L - R) / Math.max(1, n) : 0;
  const plotH = height - T - B;
  const y = (v: number) => T + plotH * (1 - (v - lo) / (hi - lo));
  const x = (i: number) => L + i * gw + gw / 2;
  const pct = (v: number) => `${Math.round(v)}%`;

  // Lines between known points only: a month with no outcomes leaves a gap.
  const segments: string[] = [];
  let run: string[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (run.length) segments.push(run.join(' '));
      run = [];
    } else run.push(`${x(i)},${y(v)}`);
  });
  if (run.length) segments.push(run.join(' '));
  const lastIdx = values
    .map((v, i) => (v === null ? -1 : i))
    .filter((i) => i >= 0)
    .at(-1);
  const everyOther = gw < 24;

  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {width ? (
        <svg width={width} height={height} role="group" aria-label={label} className="block">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={width - R} y1={y(t)} y2={y(t)} stroke={GRID} />
              <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
                {pct(t)}
              </text>
            </g>
          ))}
          {previous !== null ? (
            <line
              x1={L}
              x2={width - R}
              y1={y(previous)}
              y2={y(previous)}
              stroke={PREVIOUS}
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          ) : null}
          {segments.map((pts) => (
            <polyline key={pts} points={pts} fill="none" stroke={SERIES.first} strokeWidth={2} />
          ))}
          {values.map((v, i) => (
            <g key={categories[i]! + i}>
              {hover === i ? (
                <rect
                  x={L + i * gw}
                  y={T}
                  width={gw}
                  height={plotH}
                  fill="#047857"
                  opacity={0.06}
                />
              ) : null}
              {v !== null ? (
                <circle
                  cx={x(i)}
                  cy={y(v)}
                  r={4}
                  fill={SERIES.first}
                  stroke="#fff"
                  strokeWidth={2}
                />
              ) : null}
              {!everyOther || i % 2 === (n - 1) % 2 ? (
                <text x={x(i)} y={height - 6} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>
                  {categories[i]}
                </text>
              ) : null}
            </g>
          ))}
          {lastIdx !== undefined ? (
            <text
              x={Math.min(x(lastIdx), width - R - 14)}
              y={latestLabelY(
                y(values[lastIdx]!),
                previous === null ? null : y(previous),
                T,
                T + plotH,
              )}
              textAnchor="middle"
              fontSize={11}
              fontWeight={500}
              fill={INK}
              pointerEvents="none"
            >
              {pct(values[lastIdx]!)}
            </text>
          ) : null}
          {values.map((v, i) => (
            <rect
              key={`hit-${i}`}
              x={L + i * gw}
              y={T}
              width={gw}
              height={plotH + B}
              fill="transparent"
              className="outline-none focus-visible:stroke-emerald-strong focus-visible:stroke-2"
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              {...markProps(
                href?.(i),
                `${fullCategories[i]}: ${v === null ? 'no outcomes recorded' : `${pct(v)} adjourned`}, ${detail(i)}`,
                (h) => router.push(h),
              )}
            />
          ))}
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {hover !== null && width ? (
        <Tooltip x={x(hover)} y={T + 24} width={width}>
          <p className="font-semibold">{fullCategories[hover]}</p>
          <p className="mt-0.5 tabular-nums">
            {values[hover] === null ? 'No outcomes recorded' : `${pct(values[hover]!)} adjourned`}
          </p>
          <p className="text-white/70">{detail(hover)}</p>
        </Tooltip>
      ) : null}
    </div>
  );
}

/**
 * Baseline for the latest point's label: above the point, or below it when above would clip or
 * sit on the dashed previous-period line (text spans about 11px above its baseline).
 */
function latestLabelY(point: number, previous: number | null, top: number, bottom: number) {
  const above = point - 9;
  const below = point + 18;
  const touches = (base: number) =>
    previous !== null && previous >= base - 13 && previous <= base + 3;
  if (above - 11 >= top - 6 && !touches(above)) return above;
  if (below <= bottom + 4 && !touches(below)) return below;
  return above - 11 >= top - 6 ? above : below;
}

/** A colour key: a swatch (or dashed line) and a name. */
export function Legend({ items }: { items: { name: string; colour: string; dashed?: boolean }[] }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-muted-foreground">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          {i.dashed ? (
            <svg width="18" height="8" aria-hidden>
              <line
                x1="0"
                x2="18"
                y1="4"
                y2="4"
                stroke={i.colour}
                strokeWidth="2"
                strokeDasharray="4 3"
              />
            </svg>
          ) : (
            <span
              aria-hidden
              className="inline-block size-2.5 rounded-[2px]"
              style={{ background: i.colour }}
            />
          )}
          {i.name}
        </li>
      ))}
    </ul>
  );
}

export interface RankRow {
  key: string;
  name: string;
  value: number;
  href?: string | null;
  /** Shown instead of the value. */
  display?: string;
}

/** Ranked bars as a list: the name, the figure, and a thin bar; each row opens its list. */
export function RankList({
  rows,
  label,
  empty,
}: {
  rows: RankRow[];
  label: string;
  empty: string;
}) {
  if (!rows.length)
    return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul aria-label={label} className="-mx-1.5">
      {rows.map((r) => {
        const inner = (
          <>
            <span className="min-w-0 truncate">{r.name}</span>
            <span className="text-right font-medium tabular-nums">{r.display ?? r.value}</span>
            <span
              aria-hidden
              className="col-span-2 h-1.5 overflow-hidden rounded-full bg-[#F0EDE5]"
            >
              <span
                className="block h-full rounded-r-full bg-emerald-strong"
                style={{ width: `${(r.value / max) * 100}%` }}
              />
            </span>
          </>
        );
        const cls =
          'grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 rounded-md px-1.5 py-2 text-sm';
        return (
          <li key={r.key}>
            {r.href ? (
              <Link
                href={r.href}
                className={cn(
                  cls,
                  'hover:bg-[#F4F1E9] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                )}
              >
                {inner}
              </Link>
            ) : (
              <div className={cls}>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A card holding one chart, with "Show as table" so every figure can be read as text. */
export function ChartCard({
  title,
  hint,
  legend,
  table,
  children,
  className,
}: {
  title: string;
  hint?: string;
  legend?: React.ReactNode;
  table?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={cn('min-w-0 p-4 sm:p-5', className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[0.9375rem] font-semibold text-foreground">{title}</h3>
          {hint ? <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{hint}</p> : null}
        </div>
        {table ? (
          <button
            type="button"
            aria-pressed={asTable}
            onClick={() => setAsTable((v) => !v)}
            className="min-h-9 rounded-md px-2 text-[0.8125rem] font-medium text-emerald-strong hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {asTable ? 'Show as chart' : 'Show as table'}
          </button>
        ) : null}
      </div>
      {asTable ? (
        table
      ) : (
        <>
          {legend}
          {children}
        </>
      )}
    </Card>
  );
}

/** A plain figures table for "Show as table". The first column is the row's name. */
export function FiguresTable({
  head,
  rows,
}: {
  head: string[];
  rows: { key: string; cells: React.ReactNode[]; href?: string | null }[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-[0.8125rem] text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} scope="col" className={cn('px-2 py-2 font-medium', i && 'text-right')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-[#EEEAE0] last:border-0">
              {r.cells.map((c, i) =>
                i === 0 ? (
                  <th key={i} scope="row" className="px-2 py-2 text-left font-normal">
                    {r.href ? (
                      <Link href={r.href} className="text-emerald-strong hover:underline">
                        {c}
                      </Link>
                    ) : (
                      c
                    )}
                  </th>
                ) : (
                  <td key={i} className="px-2 py-2 text-right tabular-nums">
                    {c}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
