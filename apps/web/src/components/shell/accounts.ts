'use client';
import type { AccountsResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { apexUrl, firmUrl } from '@/lib/urls';

/** Every account signed in on this browser, each with its firms (Slack style). */
export function useAccounts() {
  return useQuery({
    queryKey: ['accounts'],
    queryFn: () => api<AccountsResponse>('/auth/accounts', { noRefresh: true }),
    staleTime: 60_000,
  });
}

/** After signing out: another signed-in account's first firm, else the login page. */
async function landAfterSignOut() {
  const left = await api<AccountsResponse>('/auth/accounts', { noRefresh: true }).catch(() => null);
  const next = left?.accounts.find((a) => a.firms.some((f) => !f.closed));
  const firm = next?.firms.find((f) => !f.closed);
  window.location.assign(firm ? firmUrl(firm.slug) : apexUrl('/login'));
}

/** Signs out the account this page acts as; other accounts stay signed in. */
export async function logout() {
  await api('/auth/logout', { method: 'POST', noRefresh: true }).catch(() => undefined);
  await landAfterSignOut();
}

export async function logoutAll() {
  await api('/auth/logout-all', { method: 'POST', noRefresh: true }).catch(() => undefined);
  window.location.assign(apexUrl('/login'));
}

export const addAccountUrl = () => apexUrl('/login?add-account=1');
