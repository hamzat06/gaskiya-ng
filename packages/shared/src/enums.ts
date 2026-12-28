import { z } from 'zod';

export const Role = z.enum(['ADMIN', 'LAWYER', 'STAFF']);
export type Role = z.infer<typeof Role>;

export const MembershipStatus = z.enum(['ACTIVE', 'DEACTIVATED']);
export type MembershipStatus = z.infer<typeof MembershipStatus>;

export const UserStatus = z.enum(['ACTIVE', 'CLOSED']);
export type UserStatus = z.infer<typeof UserStatus>;

export const SignupType = z.enum(['SOLO', 'FIRM']);
export type SignupType = z.infer<typeof SignupType>;

/** Plan names. Everything else about a plan (price, seats, storage, features) is PLANS in plans.ts. */
export const Plan = z.enum(['SOLO', 'CHAMBERS', 'FIRM', 'PRO', 'ENTERPRISE']);
export type Plan = z.infer<typeof Plan>;

export const SubscriptionStatus = z.enum(['TRIAL', 'ACTIVE', 'GRACE', 'EXPIRED', 'CANCELLED']);

export const BillingInterval = z.enum(['MONTHLY', 'ANNUAL']);
export type BillingInterval = z.infer<typeof BillingInterval>;
export const INTERVAL_LABEL: Record<BillingInterval, string> = {
  MONTHLY: 'Monthly',
  ANNUAL: 'Annual',
};
export type SubscriptionStatus = z.infer<typeof SubscriptionStatus>;

export const ClientType = z.enum(['INDIVIDUAL', 'CORPORATE']);
export type ClientType = z.infer<typeof ClientType>;

export const CaseStatus = z.enum(['ACTIVE', 'ADJOURNED', 'PENDING', 'CLOSED']);
export type CaseStatus = z.infer<typeof CaseStatus>;

export const CourtType = z.enum([
  'HIGH_COURT',
  'FEDERAL_HIGH_COURT',
  'MAGISTRATE_COURT',
  'COURT_OF_APPEAL',
]);
export type CourtType = z.infer<typeof CourtType>;

export const CaseType = z.enum([
  'CIVIL',
  'CRIMINAL',
  'LAND_PROPERTY',
  'FAMILY',
  'PROBATE',
  'COMMERCIAL',
  'EMPLOYMENT',
  'FUNDAMENTAL_RIGHTS',
  'ELECTION_PETITION',
  'CORPORATE',
  'TAX',
  'ARBITRATION',
  'APPEAL',
  'OTHER',
]);
export type CaseType = z.infer<typeof CaseType>;

export const PartyRole = z.enum([
  'CLAIMANT',
  'DEFENDANT',
  'APPELLANT',
  'RESPONDENT',
  'APPLICANT',
  'PETITIONER',
  'PROSECUTION',
  'ACCUSED',
  'INTERVENER',
  'THIRD_PARTY',
  'OTHER',
]);
export type PartyRole = z.infer<typeof PartyRole>;

export const HearingPurpose = z.enum([
  'MENTION',
  'HEARING',
  'TRIAL',
  'MOTION',
  'ADOPTION',
  'RULING',
  'JUDGMENT',
  'REPORT',
  'OTHER',
]);
export type HearingPurpose = z.infer<typeof HearingPurpose>;

export const DocumentType = z.enum([
  'PROCESS',
  'MOTION',
  'JUDGMENT',
  'CORRESPONDENCE',
  'EVIDENCE',
  'OTHER',
]);
export type DocumentType = z.infer<typeof DocumentType>;

export const TextStatus = z.enum(['PENDING', 'EXTRACTED', 'NO_TEXT', 'FAILED']);
export type TextStatus = z.infer<typeof TextStatus>;

export const ScanStatus = z.enum(['PENDING', 'CLEAN', 'INFECTED', 'NOT_SCANNED']);
export type ScanStatus = z.infer<typeof ScanStatus>;

/** Public addresses (decided 27 Dec 2026): hello@ for sales and general, support@ for customers. */
export const CONTACT_EMAIL = 'hello@gaskiya.ng';
export const SUPPORT_EMAIL = 'support@gaskiya.ng';
