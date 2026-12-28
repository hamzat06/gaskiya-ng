import {
  ACCOUNT_HEADER,
  ADD_ACCOUNT_HEADER,
  ApiError as ApiErrorSchema,
  FIRM_ACCOUNT_HEADER,
  type ErrorCode,
} from '@gaskiya/shared';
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

/**
 * Which signed-in account a request is for. On a firm's address the API works it out from the
 * firm; pages on the main site (verify, two-step, choose a firm) carry `?account=n`, and the
 * login page carries `?add-account=1` to add an account instead of replacing the main one.
 */
function accountHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const q = new URLSearchParams(window.location.search);
  const headers: Record<string, string> = {};
  const account = q.get('account');
  if (account && /^\d$/.test(account)) headers[ACCOUNT_HEADER] = account;
  if (q.get('add-account') === '1') headers[ADD_ACCOUNT_HEADER] = '1';
  const slug = currentSlug();
  if (slug) {
    headers['x-firm-slug'] = slug;
    const chosen = firmAccountChoice();
    if (chosen) headers[FIRM_ACCOUNT_HEADER] = chosen;
  }
  return headers;
}

/**
 * On a firm's address, which signed-in account to use when more than one belongs to the firm.
 * Kept per firm address (localStorage is per origin); `?as=<user id>` from the firm switcher sets
 * it. The API ignores a choice that no longer fits and picks as usual.
 */
export const FIRM_ACCOUNT_KEY = 'gaskiya:as';
const USER_ID = /^[\w-]{1,64}$/;

export function firmAccountChoice(): string | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = new URLSearchParams(window.location.search).get('as');
  if (fromUrl && USER_ID.test(fromUrl)) {
    localStorage.setItem(FIRM_ACCOUNT_KEY, fromUrl);
    return fromUrl;
  }
  const kept = localStorage.getItem(FIRM_ACCOUNT_KEY);
  return kept && USER_ID.test(kept) ? kept : null;
}

let refreshing: Promise<boolean> | null = null;

/**
 * One refresh at a time, across every tab (Web Locks). Two tabs refreshing with the same token
 * would look like token theft to the API and end the session.
 */
async function refreshOnce(): Promise<boolean> {
  refreshing ??= (async () => {
    const run = async () => {
      // The firm (or ?account) tells the API which account's session to refresh.
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: accountHeaders(),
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
  /** Act as this signed-in account (0–4) instead of the one the page decides. */
  account?: number;
}

/** One request with cookies and the current firm, refreshing the session once on 401. */
async function apiResponse(path: string, opts: ApiOptions = {}): Promise<Response> {
  const doFetch = () => {
    const headers = accountHeaders();
    if (opts.account !== undefined) headers[ACCOUNT_HEADER] = String(opts.account);
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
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
  if (!res.ok) {
    const err = await toError(res);
    // An Admin made two-step login compulsory while this page was open: reload, and the firm
    // layout shows the setup screen.
    // Not for signing in to a firm that requires it: that form shows the setup itself.
    if (
      err.code === 'TWO_STEP_REQUIRED' &&
      path !== '/firms/current' &&
      !path.startsWith('/auth/firm-sign-in')
    )
      window.location.reload();
    throw err;
  }
  return res;
}

/** Calls the API with cookies and the current firm. Throws ApiError on failure. */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const res = await apiResponse(path, opts);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** A file from the API (an invoice PDF), as a Blob. Throws ApiError on failure. */
export async function apiBlob(path: string): Promise<Blob> {
  return (await apiResponse(path)).blob();
}

/** Sends the browser to the login page, coming back here afterwards. */
export function goToLogin() {
  const next = encodeURIComponent(window.location.href);
  window.location.assign(apexUrl(`/login?next=${next}`));
}

/**
 * Uploads a form with one file, reporting progress (0–1). Uses XHR because fetch can't report
 * upload progress, which matters for a 50 MB file on mobile data. The custom header is what lets
 * the API accept multipart from us and not from a cross-site form.
 */
export async function uploadForm<T>(
  path: string,
  form: FormData,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  const send = () =>
    new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_URL}${path}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('x-gaskiya-upload', '1');
      const slug = currentSlug();
      if (slug) xhr.setRequestHeader('x-firm-slug', slug);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress?.(e.loaded / e.total);
      };
      xhr.onload = () => {
        let body: unknown = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          body = null;
        }
        resolve({ status: xhr.status, body });
      };
      xhr.onerror = () =>
        reject(
          new ApiError(
            0,
            'INTERNAL',
            'Could not reach Gaskiya. Check your connection and try again.',
          ),
        );
      xhr.onabort = () => reject(new ApiError(0, 'INTERNAL', 'Upload cancelled.'));
      signal?.addEventListener('abort', () => xhr.abort());
      xhr.send(form);
    });

  let res = await send();
  if (res.status === 401 && (await refreshOnce())) res = await send();
  if (res.status >= 200 && res.status < 300) return res.body as T;
  const parsed = ApiErrorSchema.safeParse(res.body);
  if (parsed.success) {
    const e = parsed.data.error;
    throw new ApiError(res.status, e.code, e.message, e.fields);
  }
  throw new ApiError(res.status, 'INTERNAL', 'Something went wrong. Please try again.');
}

/** Opens a document through a fresh 5-minute link. */
export async function openDocument(id: string, disposition: 'inline' | 'attachment') {
  // Open the tab first (popup blockers only allow it straight after a click), then point it at
  // the signed link once the API has checked access.
  const tab = disposition === 'inline' ? window.open('', '_blank') : null;
  try {
    const { path } = await api<{ path: string }>(
      `/documents/${id}/link?disposition=${disposition}`,
    );
    const url = `${API_URL}${path}`;
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else window.location.assign(url);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
