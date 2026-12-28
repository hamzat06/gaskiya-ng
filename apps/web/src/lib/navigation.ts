'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';

/**
 * Back buttons step back through history (decided 28 Dec 2026), and use their usual page only when
 * there's nothing in this app to go back to (a page opened from an email or a bookmark).
 *
 * The browser's Navigation API says whether a same-site page is behind this one. Where it isn't
 * available, we count our own client-side moves since the page loaded.
 */
let movedInApp = false;
const listeners = new Set<() => void>();

interface NavigationLike {
  canGoBack?: boolean;
}
function canGoBack(): boolean {
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  return typeof nav?.canGoBack === 'boolean' ? nav.canGoBack || movedInApp : movedInApp;
}

/** Mounted once (Providers): notes the first move inside the app. */
export function useTrackNavigation() {
  const pathname = usePathname();
  useEffect(() => {
    if (seenPath === null) {
      seenPath = pathname;
      return;
    }
    if (seenPath !== pathname && !movedInApp) {
      movedInApp = true;
      for (const l of listeners) l();
    }
    seenPath = pathname;
  }, [pathname]);
}
let seenPath: string | null = null;

const subscribe = (l: () => void) => {
  listeners.add(l);
  window.addEventListener('popstate', l);
  return () => {
    listeners.delete(l);
    window.removeEventListener('popstate', l);
  };
};

/** Whether "Back" has somewhere in the app to go. False while rendering on the server. */
export function useCanGoBack(): boolean {
  return useSyncExternalStore(subscribe, canGoBack, () => false);
}

/** Back if there's somewhere to go, otherwise `fallback`. */
export function useGoBack() {
  const router = useRouter();
  return (fallback: string) => (canGoBack() ? router.back() : router.push(fallback));
}

/**
 * Leaving a form after saving: the form shouldn't stay behind in history. An edit opened from the
 * page it edits returns to it; anything else replaces the form with `to`.
 */
export function useLeaveForm() {
  const router = useRouter();
  return (to: string, { backIfPossible = false } = {}) =>
    backIfPossible && canGoBack() ? router.back() : router.replace(to);
}
