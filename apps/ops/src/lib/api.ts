import { ApiError as ApiErrorSchema, type ErrorCode } from '@gaskiya/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

/** One refresh at a time across tabs: two would look like a stolen token and end the session. */
function refreshOnce(): Promise<boolean> {
  refreshing ??= (async () => {
    const run = async () => (await fetch('/ops/auth/refresh', { method: 'POST' })).ok;
    try {
      return navigator.locks
        ? await navigator.locks.request('gaskiya-ops-refresh', run)
        : await run();
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/**
 * Calls the ops API through this host's /ops proxy (same origin, so the host-only cookies go).
 * A 401 refreshes once; still 401 goes to the sign-in page.
 */
export async function api<T>(
  path: string,
  opts: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  const call = () =>
    fetch(`/ops${path}`, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: opts.body === undefined ? {} : { 'content-type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: 'no-store',
    });
  let res = await call();
  // The sign-in steps answer 401 for a wrong password: no refresh, no redirect.
  const authPath = /^\/auth\/(login|setup|code|refresh)/.test(path);
  if (res.status === 401 && !authPath && (await refreshOnce())) res = await call();
  if (res.status === 401 && !authPath) {
    window.location.assign('/login');
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
  }
  const text = await res.text();
  const json: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const parsed = ApiErrorSchema.safeParse(json);
    if (parsed.success)
      throw new ApiError(
        res.status,
        parsed.data.error.code,
        parsed.data.error.message,
        parsed.data.error.fields,
      );
    throw new ApiError(res.status, 'INTERNAL', 'Something went wrong. Please try again.');
  }
  return json as T;
}

/** The API's message; for a validation error, what each field needs (the console has no field highlights). */
export function errorText(e: unknown, fallback = 'Something went wrong. Please try again.') {
  if (!(e instanceof ApiError)) return fallback;
  const fields = Object.values(e.fields ?? {}).flat();
  return fields.length ? fields.join(' ') : e.message;
}
