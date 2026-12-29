'use client';
import { formatDateKey, OPS_METRIC_LABEL, type OpsMetric } from '@gaskiya/shared';
import { useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { naira } from '@/lib/format';
import { cn } from '@/lib/utils';

const MONEY = new Set(['mrr', 'atRisk']);
/** For these, going down is good news. */
const LOWER_IS_BETTER = new Set(['atRisk', 'cancellations']);

export const metricText = (m: Pick<OpsMetric, 'key'>, v: number) =>
  MONEY.has(m.key) ? naira(v) : v.toLocaleString('en-NG');

function change(m: OpsMetric): { text: string; tone: 'good' | 'bad' | null } {
  if (m.previous === null) return { text: 'No figure from 30 days ago yet', tone: null };
  const d = m.value - m.previous;
  if (d === 0) return { text: 'Same as 30 days ago', tone: null };
  const good = LOWER_IS_BETTER.has(m.key) ? d < 0 : d > 0;
  return {
    text: `${d > 0 ? 'Up' : 'Down'} ${metricText(m, Math.abs(d))} on 30 days ago`,
    tone: good ? 'good' : 'bad',
  };
}

const W = 200;
const H = 40;
const PAD = 4;

/**
 * A KPI tile (decided 29 Dec 2026): today's value, the change on 30 days ago in words, and a
 * 90-day sparkline. Hovering shows the day's figure; the same figures are in the table below the
 * tiles for keyboard and screen-reader users.
 */
export function KpiTile({ m }: { m: OpsMetric }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const vals = m.series.map((p) => p.value);
  const known = vals.filter((v): v is number => v !== null);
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
  const c = change(m);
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
      <div
        ref={box}
        className="relative mt-2"
        onPointerMove={(e) => {
          const r = box.current!.getBoundingClientRect();
          const i = Math.round(((e.clientX - r.left) / r.width) * (vals.length - 1));
          setHover(Math.min(vals.length - 1, Math.max(0, i)));
        }}
        onPointerLeave={() => setHover(null)}
        aria-hidden
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-10 w-full">
          {d ? (
            <path
              d={d}
              fill="none"
              stroke="#047857"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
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
        {!known.length ? (
          <span className="absolute inset-0 flex items-center text-xs text-muted-foreground">
            History starts after the first night.
          </span>
        ) : null}
        {p ? (
          <span
            className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 rounded-md bg-evergreen px-2 py-1 text-xs whitespace-nowrap text-white shadow-lift"
            style={{ left: `${Math.min(85, Math.max(15, (x(hover!) / W) * 100))}%` }}
          >
            {formatDateKey(p.date)}: {p.value === null ? 'no figure' : metricText(m, p.value)}
            {p.estimated ? ' (estimated)' : ''}
          </span>
        ) : null}
      </div>
    </Card>
  );
}
