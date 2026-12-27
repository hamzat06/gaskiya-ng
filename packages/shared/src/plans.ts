import type { Plan, SignupType } from './enums.js';

/** Seats per paid plan (SPEC "Plans"). null = unlimited. */
export const PLAN_SEATS: Record<Plan, number | null> = {
  SOLO: 1,
  FIRM: 10,
  PRO: 30,
  ENTERPRISE: null,
};

/** Seats during the trial, by how the firm signed up (SPEC "Trial seats"). */
export const TRIAL_SEATS: Record<SignupType, number> = { SOLO: 1, FIRM: 5 };

/** Seat limit for a firm: its plan's, or the trial's while no plan is picked. */
export function seatLimit(plan: Plan | null, signupType: SignupType): number | null {
  return plan ? PLAN_SEATS[plan] : TRIAL_SEATS[signupType];
}

const GB = 1024 ** 3;

/** Document storage per paid plan (SPEC "Plans"). null = unlimited. */
export const PLAN_STORAGE_BYTES: Record<Plan, number | null> = {
  SOLO: 5 * GB,
  FIRM: 25 * GB,
  PRO: 100 * GB,
  ENTERPRISE: null,
};

/** SPEC "Trial": storage capped at 25 GB. */
export const TRIAL_STORAGE_BYTES = 25 * GB;

/** Storage limit for a firm: the trial cap while on trial or with no plan, else its plan's. */
export function storageLimit(plan: Plan | null, subscriptionStatus: string): number | null {
  if (subscriptionStatus === 'TRIAL' || !plan) return TRIAL_STORAGE_BYTES;
  return PLAN_STORAGE_BYTES[plan];
}

/**
 * SPEC "Plans": inviting a team and assigning colleagues to cases come with Firm and above. The
 * trial (no plan yet) has everything.
 */
export function planHasTeam(plan: Plan | null): boolean {
  return plan !== 'SOLO';
}
