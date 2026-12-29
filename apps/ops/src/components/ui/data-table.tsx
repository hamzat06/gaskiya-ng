'use client';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export type SortDir = 'asc' | 'desc';
export type SortState = { key: string; dir: SortDir };

export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Numbers and money: right-aligned, figures lined up. */
  align?: 'right';
  /** Sortable. Without `onSort` on the table, rows are sorted here by `sortValue`. */
  sortable?: boolean;
  sortValue?: (row: T) => string | number | null;
  /** The first direction when this column is picked. Defaults to A to Z for text, else highest first. */
  firstDir?: SortDir;
  /** Words for the phone's sort list, such as "newest first". */
  dirLabels?: Record<SortDir, string>;
  className?: string;
  /** Leave out of the phone's stacked rows. */
  hideOnPhone?: boolean;
};

type Props<T> = {
  /** Read by screen readers; says what the table lists. */
  caption: string;
  columns: Column<T>[];
  /** Undefined while loading: skeleton rows show. */
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  /** Controlled sort (the server sorts). */
  sort?: SortState;
  onSort?: (next: SortState) => void;
  /** Uncontrolled sort (sorted here). */
  defaultSort?: SortState;
  empty: ReactNode;
  /** On a phone, shown beside the first column (a status, usually). */
  phoneAside?: (row: T) => ReactNode;
  /** Extra lines under a phone row (actions, long text). */
  phoneFooter?: (row: T) => ReactNode;
  loadingRows?: number;
  /** Plain table with no card around it (inside another card). */
  bare?: boolean;
  /** A table inside a card that should scroll on its own (most don't: the page scrolls). */
  maxHeightClass?: string;
  /** Small number tables stay a table on a phone too. */
  alwaysTable?: boolean;
};

const defaultLabels = (c: Column<unknown>): Record<SortDir, string> =>
  c.dirLabels ??
  (c.align === 'right'
    ? { asc: 'lowest first', desc: 'highest first' }
    : { asc: 'A to Z', desc: 'Z to A' });

/** Which sides of a sideways-scrolling table have more columns past the edge. */
function useEdges() {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [measure]);
  return { ref, edges, measure };
}

/**
 * The console's tables (decided 29 Dec 2026): sortable columns with aria-sort, skeleton rows
 * while loading, an empty state, numbers right-aligned. A table wider than the screen scrolls
 * sideways in its card (never clipped), with the first column pinned and a fade at the edge that
 * has more; the box can then be focused and scrolled with the arrow keys. On a phone each row
 * stacks into a card with the column names beside the values, and sorting is a list.
 */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  sort: controlled,
  onSort,
  defaultSort,
  empty,
  phoneAside,
  phoneFooter,
  loadingRows = 6,
  bare,
  maxHeightClass = '',
  alwaysTable,
}: Props<T>) {
  const [local, setLocal] = useState<SortState | undefined>(defaultSort);
  const sort = controlled ?? local;
  const setSort = onSort ?? setLocal;
  const sortId = useId();
  const { ref: scroller, edges, measure } = useEdges();
  const scrolls = edges.left || edges.right;

  const shown = useMemo(() => {
    if (!rows || onSort || !sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const m = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = col.sortValue!(a);
      const y = col.sortValue!(b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (x < y ? -1 : x > y ? 1 : 0) * m;
    });
  }, [rows, onSort, sort, columns]);

  const pick = (c: Column<T>) => {
    if (sort?.key === c.key) setSort({ key: c.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' });
    else setSort({ key: c.key, dir: c.firstDir ?? (c.align === 'right' ? 'desc' : 'asc') });
  };
  const sortable = columns.filter((c) => c.sortable);
  const [first, ...rest] = columns;
  const phoneCols = rest.filter((c) => !c.hideOnPhone);

  if (shown && !shown.length) return <>{empty}</>;
  const tight = alwaysTable ? 'px-2 first:pl-0 last:pr-0 sm:px-4' : 'px-3 first:pl-4 last:pr-4';

  // The first column stays put while the rest scroll under it (laptop tables only).
  const pin = alwaysTable
    ? ''
    : cn(
        'md:sticky md:left-0 md:z-[2]',
        // Scrolled: a line and a soft shadow mark where the other columns slide under.
        edges.left &&
          "md:shadow-[inset_-1px_0_0_var(--color-border-strong)] md:after:pointer-events-none md:after:absolute md:after:inset-y-0 md:after:-right-3 md:after:w-3 md:after:bg-gradient-to-r md:after:from-[rgba(1,40,33,0.10)] md:after:to-transparent md:after:content-['']",
      );
  const table = (
    <div className="relative">
      <div
        ref={scroller}
        onScroll={measure}
        {...(scrolls
          ? { tabIndex: 0, role: 'region', 'aria-label': `${caption}, scrolls sideways` }
          : {})}
        className={cn(
          'overflow-x-auto focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
          maxHeightClass && cn('overflow-y-auto', maxHeightClass),
        )}
      >
        <table className="w-full text-left text-sm">
          <caption className="sr-only">
            {caption}
            {sort ? `, sorted by ${columns.find((c) => c.key === sort.key)?.header}` : ''}
          </caption>
          <thead>
            <tr className="text-[0.75rem] text-muted-foreground">
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={
                      c.sortable
                        ? active
                          ? sort!.dir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                        : undefined
                    }
                    className={cn(
                      'border-b border-border bg-card py-2.5 font-semibold',
                      maxHeightClass && 'sticky top-0 z-[3]',
                      c === first && pin,
                      // Small tables that stay tables on a phone may wrap their headings.
                      alwaysTable ? 'align-bottom' : 'whitespace-nowrap',
                      tight,
                      c.align === 'right' && 'text-right',
                    )}
                  >
                    {c.sortable ? (
                      <button
                        type="button"
                        onClick={() => pick(c)}
                        className={cn(
                          '-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          active && 'text-foreground',
                          c.align === 'right' && 'flex-row-reverse',
                        )}
                      >
                        {c.header}
                        {active ? (
                          sort!.dir === 'asc' ? (
                            <ArrowUp className="size-3.5" aria-hidden />
                          ) : (
                            <ArrowDown className="size-3.5" aria-hidden />
                          )
                        ) : (
                          <ArrowUpDown className="size-3.5 opacity-40" aria-hidden />
                        )}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown
              ? shown.map((r) => (
                  <tr key={rowKey(r)} className="group align-top">
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        className={cn(
                          // Solid colours, so pinned cells hide what scrolls under them.
                          'bg-card py-3 group-hover:bg-row-hover',
                          c === first && pin,
                          tight,
                          c.align === 'right' && 'text-right whitespace-nowrap tabular-nums',
                          c.className,
                        )}
                      >
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                ))
              : Array.from({ length: loadingRows }, (_, i) => (
                  <tr key={i} aria-hidden>
                    {columns.map((c) => (
                      <td key={c.key} className={cn('bg-card py-3.5', c === first && pin, tight)}>
                        <Skeleton
                          className={cn('h-4', c.align === 'right' ? 'ml-auto w-10' : 'w-24')}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      {edges.right ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 z-[4] w-10 bg-gradient-to-l from-card to-transparent"
        />
      ) : null}
    </div>
  );

  return (
    <div aria-busy={!shown}>
      {/* Laptop: a table. */}
      <div className={alwaysTable ? undefined : 'hidden md:block'}>
        {bare ? table : <Card className="overflow-clip">{table}</Card>}
      </div>
      {/* Phone: stacked rows, sorting as a list. */}
      {alwaysTable ? null : (
        <div className="md:hidden">
          {sortable.length ? (
            <div className="mb-3 flex items-center gap-2">
              <Label htmlFor={sortId} className="shrink-0 text-[0.8125rem]">
                Sort by
              </Label>
              <Select
                id={sortId}
                value={sort ? `${sort.key}:${sort.dir}` : ''}
                onChange={(e) => {
                  const [key, dir] = e.target.value.split(':') as [string, SortDir];
                  setSort({ key, dir });
                }}
              >
                {sortable.flatMap((c) => {
                  const l = defaultLabels(c as Column<unknown>);
                  return (['asc', 'desc'] as const).map((d) => (
                    <option key={`${c.key}:${d}`} value={`${c.key}:${d}`}>
                      {c.header}, {l[d]}
                    </option>
                  ));
                })}
              </Select>
            </div>
          ) : null}
          <ul className={cn('space-y-3', bare && 'space-y-0 divide-y divide-border')}>
            {shown
              ? shown.map((r) => (
                  <li key={rowKey(r)} className={bare ? 'py-3' : undefined}>
                    <div
                      className={
                        bare ? undefined : 'rounded-xl border border-border bg-card px-4 py-3'
                      }
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">{first!.cell(r)}</div>
                        {phoneAside ? <div className="shrink-0">{phoneAside(r)}</div> : null}
                      </div>
                      {phoneCols.length ? (
                        <dl className="mt-2 grid grid-cols-[minmax(0,9rem)_1fr] gap-x-3 gap-y-1 text-[0.8125rem]">
                          {phoneCols.map((c) => (
                            <div key={c.key} className="contents">
                              <dt className="text-muted-foreground">{c.header}</dt>
                              <dd
                                className={cn(
                                  'min-w-0 break-words',
                                  c.align === 'right' && 'tabular-nums',
                                )}
                              >
                                {c.cell(r)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                      {phoneFooter ? <div className="mt-2">{phoneFooter(r)}</div> : null}
                    </div>
                  </li>
                ))
              : Array.from({ length: Math.min(loadingRows, 4) }, (_, i) => (
                  <li key={i} aria-hidden>
                    <Skeleton className="h-24 rounded-xl" />
                  </li>
                ))}
          </ul>
        </div>
      )}
    </div>
  );
}
