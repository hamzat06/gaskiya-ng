'use client';
import { OPS_PAGE_SIZES } from '@gaskiya/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

/** Up to this many pages get a "Page N" list; past it, Previous and Next only. */
const PICK_MAX = 200;

/**
 * Every console list's footer (decided 29 Dec 2026): "Showing 26–50 of 132 firms", rows a page
 * (25, 50 or 100), Previous, the page, Next. Shown whenever the list has rows, even on one page,
 * so the count is always there. A page past the end (after a filter shrinks the list) moves to
 * the last page.
 */
export function Pagination({
  page,
  pageSize,
  total,
  noun,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number | undefined;
  /** Singular and plural, such as ['firm', 'firms']. */
  noun: [string, string];
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  const sizeId = useId();
  const pageId = useId();
  const pages = Math.max(1, Math.ceil((total ?? 0) / pageSize));
  useEffect(() => {
    if (total !== undefined && total > 0 && page > pages) onPage(pages);
  }, [total, page, pages]);
  if (!total) return null;

  const from = Math.min(total, (page - 1) * pageSize + 1);
  const to = Math.min(total, page * pageSize);
  return (
    <nav
      aria-label={`Pages of ${noun[1]}`}
      className="mt-4 flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-muted-foreground" aria-live="polite">
        Showing{' '}
        <span className="font-medium text-foreground tabular-nums">
          {from}–{to}
        </span>{' '}
        of <span className="font-medium text-foreground tabular-nums">{total}</span>{' '}
        {total === 1 ? noun[0] : noun[1]}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex items-center gap-2">
          <Label htmlFor={sizeId} className="text-[0.8125rem] whitespace-nowrap">
            Rows a page
          </Label>
          <Select
            id={sizeId}
            className="w-20"
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
          >
            {OPS_PAGE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft aria-hidden /> Previous
          </Button>
          {pages > 1 && pages <= PICK_MAX ? (
            <div className="flex items-center gap-2">
              <Label htmlFor={pageId} className="sr-only">
                Page
              </Label>
              <Select
                id={pageId}
                className="w-auto"
                value={Math.min(page, pages)}
                onChange={(e) => onPage(Number(e.target.value))}
              >
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i} value={i + 1}>
                    Page {i + 1}
                  </option>
                ))}
              </Select>
              <span className="whitespace-nowrap text-muted-foreground">of {pages}</span>
            </div>
          ) : (
            <span className="whitespace-nowrap text-muted-foreground">
              Page {Math.min(page, pages)} of {pages}
            </span>
          )}
          <Button
            variant="outline"
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
            aria-label="Next page"
          >
            Next <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
    </nav>
  );
}
