'use client';
import { OPS_DEFAULT_PAGE_SIZE, OPS_PAGE_SIZES } from '@gaskiya/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/**
 * A console list's state in the address (decided 29 Dec 2026): filters, sort, page and rows a
 * page, so a list can be shared, reloaded and gone back to. Any change other than the page goes
 * back to page 1. Pages that call this sit inside <Suspense> (useSearchParams).
 */
export function useListParams() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const size = Number(get('size'));
  const pageSize = (OPS_PAGE_SIZES as readonly number[]).includes(size)
    ? size
    : OPS_DEFAULT_PAGE_SIZE;
  const page = Math.max(1, Math.floor(Number(get('page'))) || 1);

  const set = (next: Record<string, string | number | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '') p.delete(k);
      else p.set(k, String(v));
    }
    if (!('page' in next)) p.delete('page');
    if (p.get('page') === '1') p.delete('page');
    if (p.get('size') === String(OPS_DEFAULT_PAGE_SIZE)) p.delete('size');
    router.replace(`${path}${p.size ? `?${p}` : ''}`, { scroll: false });
  };

  return {
    get,
    set,
    page,
    pageSize,
    /** For the API: page and pageSize added to the given filters. */
    query: (filters: Record<string, string>) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
      q.set('page', String(page));
      q.set('pageSize', String(pageSize));
      return q.toString();
    },
  };
}
