'use client';
import {
  addDays,
  formatDateKey,
  lagosDateKey,
  OPS_METRIC_LABEL,
  opsMetricChange,
  type OpsMetric,
} from '@gaskiya/shared';
import { type ReactNode, useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { naira } from '@/lib/format';
import { cn } from '@/lib/utils';

const MONEY = new Set(['mrr', 'atRisk']);

export const metricText = (m: Pick<OpsMetric, 'key'>, v: number) =>
  MONEY.has(m.key) ? naira(v) : v.toLocaleString('en-NG');

/** "Sun 29 Nov": the comparison day, short (decided 29 Dec 2026). */
const shortDay = (key: string) => formatDateKey(key).replace(/ \d{4}$/, '');

/** "Up 522 since Sun 29 Nov": colour by good or bad news (opsMetricChange), never up or down. */
function change(m: OpsMetric, since: string): { text: string; tone: 'good' | 'bad' | null } {
  const { diff: d, tone } = opsMetricChange(m.key, m.value, m.previous);
  const day = shortDay(since);
  if (d === null) return { text: `No figure for ${day} yet`, tone: null };
  if (d === 0) return { text: `Same as on ${day}`, tone: null };
  return { text: `${d > 0 ? 'Up' : 'Down'} ${metricText(m, Math.abs(d))} since ${day}`, tone };
}

const W = 200;
const H = 40;
const PAD = 4;

/**
 * A KPI tile (decided 29 Dec 2026): today's value, the change since 30 days ago in words, and a
 * 90-day sparkline (left out with fewer than 2 days of figures). Hovering shows the day's figure
 * in a line of its own above the chart, so it never covers the value; the same figures are in
 * the table below the tiles for keyboard and screen-reader users.
 */
export function KpiTile({ m, asOf, extra }: { m: OpsMetric; asOf: string; extra?: ReactNode }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const vals = m.series.map((p) => p.value);
  const known = vals.filter((v): v is number => v !== null);
  const draw = known.length >= 2;
  const max = Math.max(...known, 0);
  const min = Math.min(...known, 0);
  const x = (i: number) => PAD + (i / Math.max(1, vals.length - 1)) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - ((v - min) / (max - min || 1)) * (H - 2 * PAD);
  // Gaps where a day has no figure.
  let d = '';
  vals.forEach((v, i) => {
    if (v === null) return;
    d += `${i && vals[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  const c = change(m, addDays(lagosDateKey(asOf), -30));
  const p = hover === null ? null : m.series[hover];

  return (
    <Card className="px-4 pt-4 pb-3 sm:px-5">
      <p className="text-[0.8125rem] font-medium text-muted-foreground">
        {OPS_METRIC_LABEL[m.key]}
      </p>
      <p className="mt-0.5 font-display text-2xl font-semibold text-evergreen tabular-nums sm:text-[1.75rem]">
        {metricText(m, m.value)}
      </p>
      <p className="text-xs text-muted-foreground">
        <span
          className={cn(
            'font-semibold',
            c.tone === 'good' && 'text-success-fg',
            c.tone === 'bad' && 'text-danger-fg',
          )}
        >
          {c.text}
        </span>
      </p>
      {extra ? <p className="text-xs text-muted-foreground">{extra}</p> : null}
      {draw ? (
        <>
          {/* The hovered day's figure: its own line above the chart, never over the value. */}
          <div className="relative mt-1 h-5" aria-hidden>
            {p ? (
              <span
                className="absolute top-0 -translate-x-1/2 rounded bg-evergreen px-1.5 text-[0.6875rem] leading-5 whitespace-nowrap text-white"
                style={{ left: `${Math.min(75, Math.max(25, (x(hover!) / W) * 100))}%` }}
              >
                {formatDateKey(p.date)}: {p.value === null ? 'no figure' : metricText(m, p.value)}
                {p.estimated ? ' (estimated)' : ''}
              </span>
            ) : null}
          </div>
          <div
            ref={box}
            className="relative"
            onPointerMove={(e) => {
              const r = box.current!.getBoundingClientRect();
              const i = Math.round(((e.clientX - r.left) / r.width) * (vals.length - 1));
              setHover(Math.min(vals.length - 1, Math.max(0, i)));
            }}
            onPointerLeave={() => setHover(null)}
            aria-hidden
          >
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-10 w-full">
              <path
                d={d}
                fill="none"
                stroke="#047857"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              {hover !== null && vals[hover] !== null ? (
                <line
                  x1={x(hover)}
                  x2={x(hover)}
                  y1={0}
                  y2={H}
                  stroke="#d6d1c3"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>
            {/* End and hover dots in HTML, so they stay round when the line stretches. */}
            {[hover, vals.length - 1].map((i, k) =>
              i !== null && vals[i] !== null ? (
                <span
                  key={k}
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-emerald-strong"
                  style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(vals[i]!) / H) * 100}%` }}
                />
              ) : null,
            )}
          </div>
        </>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          The chart starts once there are two days of figures.
        </p>
      )}
    </Card>
  );
}
