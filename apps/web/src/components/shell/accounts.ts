'use client';
import type { AccountsResponse, FirmSignOutResponse, MyInvitesResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, FIRM_ACCOUNT_KEY, firmAccountChoice } from '@/lib/api';
import { apexUrl, firmUrl } from '@/lib/urls';

/** Every account signed in on this browser, each with its firms (Slack style). */
export function useAccounts() {
  return useQuery({
    queryKey: ['accounts'],
    queryFn: () => api<AccountsResponse>('/auth/accounts', { noRefresh: true }),
    staleTime: 60_000,
  });
}

/** Pending invites to this account's email, for "Invites for you" in the firm switcher. */
export function useMyInvites() {
  return useQuery({
    queryKey: ['invites', 'mine'],
    queryFn: () => api<MyInvitesResponse>('/invites/mine'),
    staleTime: 60_000,
  });
}

/** After signing out: a firm another signed-in account is signed in to, else the login page. */
async function landAfterSignOut() {
  const left = await api<AccountsResponse>('/auth/accounts', { noRefresh: true }).catch(() => null);
  const open = (f: AccountsResponse['accounts'][number]['firms'][number]) =>
    f.signedIn && !f.closed;
  const firm = left?.accounts.flatMap((a) => a.firms).find(open);
  window.location.assign(firm ? firmUrl(firm.slug) : apexUrl('/login'));
}

/** Signs out the account this page acts as; other accounts stay signed in. */
export async function logout() {
  await api('/auth/logout', { method: 'POST', noRefresh: true }).catch(() => undefined);
  await landAfterSignOut();
}

/**
 * "Log out of this firm": this browser stays signed in to its other firms. If it was the last
 * one, the account is logged out as with Log out.
 */
export async function logoutOfFirm(firmId: string) {
  const r = await api<FirmSignOutResponse>('/auth/firm-sign-out', {
    body: { firmId },
    noRefresh: true,
  }).catch(() => null);
  if (r?.nextSlug) return window.location.assign(firmUrl(r.nextSlug));
  await landAfterSignOut();
}

export async function logoutAll() {
  await api('/auth/logout-all', { method: 'POST', noRefresh: true }).catch(() => undefined);
  window.location.assign(apexUrl('/login'));
}

export const addAccountUrl = () => apexUrl('/login?add-account=1');

/** Opens a firm as a given account: the firm's address remembers the choice. */
export const firmAsUrl = (slug: string, userId: string) =>
  firmUrl(slug, `/?as=${encodeURIComponent(userId)}`);

/** Use another signed-in account for this firm, and reload as that account. */
export function openFirmAs(userId: string) {
  localStorage.setItem(FIRM_ACCOUNT_KEY, userId);
  window.location.reload();
}

/** Keeps a `?as=` choice from the switcher, then tidies it out of the address bar. */
export function useKeepAccountChoice() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('as')) return;
    firmAccountChoice();
    url.searchParams.delete('as');
    history.replaceState(history.state, '', url.toString());
  }, []);
}
