'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';

/**
 * Filters kept in the address (so Back and shared links keep them). The router shows a change a
 * moment after `replace`, so two quick changes (pick a court, then dates) must build on each
 * other, not on the older address, or the second undoes the first. `set` builds on the newest
 * change we asked for until the address catches up.
 */
export function useQueryState() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const pending = useRef<string[]>([]);

  const current = params.toString();
  // Once the page shows an address, drop it and the changes before it. Done after the update
  // is on screen, never during render: Next renders address changes in the background, and a
  // click handled before that render shows must still build on the pending change.
  // An address we didn't ask for (Back, a link) clears the list.
  useEffect(() => {
    const seen = pending.current.indexOf(current);
    pending.current = seen >= 0 ? pending.current.slice(seen + 1) : [];
  }, [current]);

  const get = (key: string) => params.get(key) ?? '';

  /** Sets or (with '' / null) removes keys. Clears `page` unless it's one of the changes. */
  const set = useCallback(
    (changes: Record<string, string | null | undefined>) => {
      const latest = pending.current.at(-1) ?? params.toString();
      const next = new URLSearchParams(latest);
      for (const [k, v] of Object.entries(changes)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      if (!('page' in changes)) next.delete('page');
      const qs = next.toString();
      if (qs === latest) return;
      pending.current = [...pending.current, qs];
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  /** Removes every key. */
  const clear = useCallback(() => {
    pending.current = [...pending.current, ''];
    router.replace(pathname, { scroll: false });
  }, [pathname, router]);

  return { get, set, clear, params };
}
