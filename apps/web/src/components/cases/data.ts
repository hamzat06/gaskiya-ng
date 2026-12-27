'use client';
import type { CourtsResponse, DirectoryResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';

/** Court list (shared reference data): changes rarely, so it is kept for the session. */
export function useCourts() {
  return useQuery({
    queryKey: ['courts'],
    queryFn: () => api<CourtsResponse>('/courts'),
    staleTime: Infinity,
  });
}

/** Active colleagues (names and roles), for assignee pickers and the lawyer filter. */
export function useDirectory() {
  return useQuery({
    queryKey: ['directory'],
    queryFn: () => api<DirectoryResponse>('/members/directory'),
    staleTime: 60_000,
  });
}

export const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiError ? e.message : fallback;
export const isNotFound = (e: unknown) => e instanceof ApiError && e.status === 404;

/** True when the firm may assign colleagues (Firm plan and up, or the trial). */
export function canAssignOthers(firm: { plan: string | null; subscriptionStatus: string }) {
  return firm.subscriptionStatus === 'TRIAL' || firm.plan !== 'SOLO';
}
