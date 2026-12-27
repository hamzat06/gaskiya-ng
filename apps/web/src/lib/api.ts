import { ApiError as ApiErrorSchema, type ErrorCode } from '@gaskiya/shared';
import { API_URL, apexUrl, currentSlug } from './urls';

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

/**
 * One refresh at a time, across every tab (Web Locks). Two tabs refreshing with the same token
 * would look like token theft to the API and end the session.
 */
async function refreshOnce(): Promise<boolean> {
  refreshing ??= (async () => {
    const run = async () => {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      return res.ok;
    };
    try {
      return typeof navigator !== 'undefined' && navigator.locks
        ? await navigator.locks.request('gaskiya-refresh', run)
        : await run();
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

async function toError(res: Response): Promise<ApiError> {
  const parsed = ApiErrorSchema.safeParse(await res.json().catch(() => null));
  if (parsed.success) {
    const e = parsed.data.error;
    return new ApiError(res.status, e.code, e.message, e.fields);
  }
  return new ApiError(res.status, 'INTERNAL', 'Something went wrong. Please try again.');
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT';
  body?: unknown;
  /** Don't try a token refresh on 401 (login, sign-up and friends). */
  noRefresh?: boolean;
}

/** Calls the API with cookies and the current firm. Throws ApiError on failure. */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const doFetch = () => {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const slug = currentSlug();
    if (slug) headers['x-firm-slug'] = slug;
    return fetch(`${API_URL}${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      credentials: 'include',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  };

  let res = await doFetch();
  if (res.status === 401 && !opts.noRefresh) {
    if (await refreshOnce()) res = await doFetch();
  }
  if (!res.ok) throw await toError(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Sends the browser to the login page, coming back here afterwards. */
export function goToLogin() {
  const next = encodeURIComponent(window.location.href);
  window.location.assign(apexUrl(`/login?next=${next}`));
}
