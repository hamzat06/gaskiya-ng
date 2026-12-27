import { z } from 'zod';
import { AnyPassword } from './auth.js';

/**
 * Two-step login (SPEC "Two-step login", moved to Phase 1 on 27 Dec 2026): codes from an
 * authenticator app (TOTP, RFC 6238), with single-use backup codes.
 */

export const BACKUP_CODE_COUNT = 10;
/** How long "Don't ask again on this device" lasts. */
export const TRUSTED_DEVICE_DAYS = 30;

/** 6 digits; spaces people type from the app ("123 456") are dropped. */
export const AuthenticatorCode = z
  .string()
  .transform((v) => v.replace(/\s+/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your app'));

/** "k7m2p-9xq4r": 10 letters and digits, the dash and case don't matter. */
export const BackupCode = z
  .string()
  .transform((v) => v.toLowerCase().replace(/[\s-]+/g, ''))
  .pipe(z.string().regex(/^[a-z0-9]{10}$/, 'Enter one of your backup codes, like k7m2p-9xq4r'));

/** The login step after the password: an app code or a backup code. */
export const TwoStepLoginBody = z.union([
  z.object({ code: AuthenticatorCode, trustDevice: z.boolean().default(false) }),
  z.object({ backupCode: BackupCode, trustDevice: z.boolean().default(false) }),
]);
export type TwoStepLoginBody = z.input<typeof TwoStepLoginBody>;

export const TwoStepStatus = z.object({
  enabled: z.boolean(),
  enabledAt: z.iso.datetime().nullable(),
  backupCodesLeft: z.number().int(),
  /** Firms (by name) that require it: it can't be turned off while any does. */
  requiredBy: z.array(z.string()),
});
export type TwoStepStatus = z.infer<typeof TwoStepStatus>;

/** Shown once while setting up: the QR code is drawn from `otpauthUrl`. */
export const TwoStepSetupResponse = z.object({
  /** Base32, for typing into the app by hand. */
  secret: z.string(),
  otpauthUrl: z.string(),
});
export type TwoStepSetupResponse = z.infer<typeof TwoStepSetupResponse>;

export const EnableTwoStepBody = z.object({ code: AuthenticatorCode });
export type EnableTwoStepBody = z.input<typeof EnableTwoStepBody>;

/** Shown once. Only hashes are kept. */
export const BackupCodesResponse = z.object({ backupCodes: z.array(z.string()) });
export type BackupCodesResponse = z.infer<typeof BackupCodesResponse>;

export const DisableTwoStepBody = z.object({ password: AnyPassword, code: AuthenticatorCode });
export type DisableTwoStepBody = z.input<typeof DisableTwoStepBody>;

export const NewBackupCodesBody = z.object({ password: AnyPassword });
export type NewBackupCodesBody = z.input<typeof NewBackupCodesBody>;

export const FirmTwoStepBody = z.object({ required: z.boolean() });
export type FirmTwoStepBody = z.input<typeof FirmTwoStepBody>;

/** "k7m2p9xq4r" → "k7m2p-9xq4r", for showing. */
export function formatBackupCode(code: string): string {
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}
