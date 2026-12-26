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
