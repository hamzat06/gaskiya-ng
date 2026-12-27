'use client';
import type { CurrentFirmResponse, MeResponse } from '@gaskiya/shared';
import { createContext, useContext } from 'react';

export interface FirmContextValue {
  firm: CurrentFirmResponse;
  me: MeResponse;
}

export const FirmContext = createContext<FirmContextValue | null>(null);

/** The firm the page is on and the signed-in person. Only inside the firm layout. */
export function useFirm(): FirmContextValue {
  const value = useContext(FirmContext);
  if (!value) throw new Error('useFirm must be used inside the firm layout');
  return value;
}

/**
 * True when the firm's subscription has ended (SPEC "Plans": read-only). Pages hide their add,
 * edit and delete controls; the banner explains why. The API refuses writes either way.
 */
export function useReadOnly(): boolean {
  return useFirm().firm.subscriptionStatus === 'EXPIRED';
}
