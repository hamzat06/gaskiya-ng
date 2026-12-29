import { z } from 'zod';
import { Plan, Role, SignupType, SubscriptionStatus } from './enums.js';
import { PhoneNumber } from './phone.js';
import { FirmSlug } from './tenancy.js';

// ───────────── Building blocks ─────────────

export const Email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Enter a valid email address'));

/** Short list of passwords people actually use; the API also blocks these. */
const COMMON_PASSWORDS = new Set([
  '1234567890',
  '12345678910',
  '0123456789',
  'password123',
  'password12',
  'password1234',
  'qwertyuiop',
  'qwerty1234',
  'qwerty12345',
  '1q2w3e4r5t',
  'iloveyou12',
  'abcdefghij',
  'abc1234567',
  'passw0rd123',
  'welcome123',
  'admin12345',
  'letmein123',
  'gaskiya123',
  'lawyer1234',
  'nigeria123',
  'naija12345',
  '11111111111',
  '0000000000',
  '1111111111',
  'aaaaaaaaaa',
  'football12',
  'princess12',
  'sunshine12',
  'chelsea123',
  'arsenal123',
]);

export const PASSWORD_MIN = 10;

export const NewPassword = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .max(128, 'Use at most 128 characters')
  .refine(
    (p) => !COMMON_PASSWORDS.has(p.toLowerCase()),
    'This password is too common. Choose another.',
  );

/** Login only checks presence: rules can change without locking anyone out. */
export const AnyPassword = z.string().min(1, 'Enter your password').max(128);

export const FullName = z.string().trim().min(2, 'Enter your full name').max(120);

export const EmailCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

// ───────────── Sign-up ─────────────

const FirmFields = {
  firmName: z.string().trim().min(2, 'Enter the firm name').max(120),
  slug: FirmSlug,
  firmEmail: Email,
};

export const SignupSoloBody = z.object({
  type: z.literal(SignupType.enum.SOLO),
  fullName: FullName,
  email: Email,
  password: NewPassword,
  ...FirmFields,
});

export const SignupFirmBody = z.object({
  type: z.literal(SignupType.enum.FIRM),
  ...FirmFields,
  firmPhone: PhoneNumber,
  nbaNumber: optionalText(40),
  address: optionalText(200),
  city: optionalText(80),
  state: optionalText(40),
  fullName: FullName,
  email: Email,
  password: NewPassword,
});

export const SignupBody = z.discriminatedUnion('type', [SignupSoloBody, SignupFirmBody]);
export type SignupBody = z.input<typeof SignupBody>;
export type SignupSoloBody = z.input<typeof SignupSoloBody>;
export type SignupFirmBody = z.input<typeof SignupFirmBody>;

export const SlugAvailabilityQuery = z.object({ slug: z.string().max(60) });
export const SlugAvailabilityResponse = z.object({
  slug: z.string(),
  available: z.boolean(),
  reason: z.enum(['taken', 'invalid', 'reserved']).optional(),
  message: z.string().optional(),
});
export type SlugAvailabilityResponse = z.infer<typeof SlugAvailabilityResponse>;

/** Suggests a slug from a name: "Ada Obi & Co." -> "ada-obi-co". */
export function suggestSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '');
}

// ───────────── Verification, login, reset ─────────────

export const VerifyEmailBody = z.object({ code: EmailCode });
export type VerifyEmailBody = z.input<typeof VerifyEmailBody>;

export const LoginBody = z.object({ email: Email, password: AnyPassword });
export type LoginBody = z.input<typeof LoginBody>;

export const ForgotPasswordBody = z.object({ email: Email });
export type ForgotPasswordBody = z.input<typeof ForgotPasswordBody>;

export const ResetPasswordBody = z.object({ email: Email, code: EmailCode, password: NewPassword });
export type ResetPasswordBody = z.input<typeof ResetPasswordBody>;

export const SwitchFirmBody = z.object({ firmId: z.uuid() });
export type SwitchFirmBody = z.input<typeof SwitchFirmBody>;

/**
 * Signing this browser in to another of your firms (decision 28 Dec 2026, Slack style): the
 * password, then the two-step code unless this device is remembered.
 */
export const FirmSignInBody = z.object({
  firmId: z.uuid(),
  password: z.string().min(1, 'Enter your password').max(200),
});
export type FirmSignInBody = z.input<typeof FirmSignInBody>;

/** "Log out of this firm". */
export const FirmSignOutBody = z.object({ firmId: z.uuid() });
export type FirmSignOutBody = z.input<typeof FirmSignOutBody>;
/**
 * `ended`: it was this session's last firm, so the whole session ended too. Otherwise `nextSlug`
 * is a firm the session is still signed in to, to land on.
 */
export const FirmSignOutResponse = z.object({
  ended: z.boolean(),
  nextSlug: z.string().nullable(),
});
export type FirmSignOutResponse = z.infer<typeof FirmSignOutResponse>;

// ───────────── Responses ─────────────

export const MyFirm = z.object({
  firmId: z.string(),
  membershipId: z.string(),
  name: z.string(),
  slug: z.string(),
  role: Role,
  logoUrl: z.string().nullable(),
  brandColour: z.string().nullable(),
  /** Closed by an Admin: only its Admins can open it, to reopen it. */
  closed: z.boolean(),
  /**
   * This session is signed in to the firm. Firms you belong to but haven't signed in to here
   * show under "Add a firm", each with Sign in.
   */
  signedIn: z.boolean(),
  /** The firm's Admins require two-step login: signing in to it needs two-step turned on. */
  twoStepRequired: z.boolean(),
});
export type MyFirm = z.infer<typeof MyFirm>;

/** Accounts one browser can be signed in to at once (Slack style), each with its own session. */
export const MAX_ACCOUNTS = 5;
/** Header naming the account a request acts as (0–4). Without it, the firm decides. */
export const ACCOUNT_HEADER = 'x-gsk-account';
/** Header asking a login, sign-up or invite to add an account instead of replacing the main one. */
export const ADD_ACCOUNT_HEADER = 'x-gsk-add-account';
/**
 * On a firm's address: the user id of the signed-in account to use there, when more than one of
 * this browser's accounts belongs to the firm. Ignored if that account isn't signed in or isn't a
 * member; the firm then decides as usual.
 */
export const FIRM_ACCOUNT_HEADER = 'x-gsk-as';

export const SignedInAccount = z.object({
  account: z.number().int(),
  userId: z.string(),
  fullName: z.string(),
  email: z.string(),
  firms: z.array(MyFirm),
});
export type SignedInAccount = z.infer<typeof SignedInAccount>;

export const AccountsResponse = z.object({ accounts: z.array(SignedInAccount) });
export type AccountsResponse = z.infer<typeof AccountsResponse>;

export const MeResponse = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    fullName: z.string(),
    phone: z.string().nullable(),
    emailVerified: z.boolean(),
    twoStepEnabled: z.boolean(),
    /** An Admin reset it (lost phone) and it isn't set up again yet: the app asks them to. */
    twoStepWasReset: z.boolean(),
  }),
  /** Active memberships only. */
  firms: z.array(MyFirm),
  activeFirmId: z.string().nullable(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/**
 * Returned by sign-up, login, verify and switch. `next` tells the web app where to go:
 * - verify: show the code screen
 * - two-step: show the authenticator-code screen (password was right; no session yet)
 * - firm: go to firm.slug's dashboard
 * - choose-firm: show the firm chooser
 * - no-firm: the account has no active firm (e.g. all memberships deactivated)
 */
export const AuthResult = z.object({
  next: z.enum(['verify', 'two-step', 'firm', 'choose-firm', 'no-firm']),
  firm: z.object({ id: z.string(), slug: z.string(), name: z.string() }).nullable(),
  /** Which signed-in account (0–4) this is, when the browser holds more than one. */
  account: z.number().int().min(0).optional(),
  /**
   * The account that just signed in, when the browser holds more than one: the firm's address
   * opens as this account (`?as=`), not the one used there before.
   */
  userId: z.string().optional(),
});
export type AuthResult = z.infer<typeof AuthResult>;

export const CurrentFirmResponse = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  logoUrl: z.string().nullable(),
  brandColour: z.string().nullable(),
  signupType: SignupType,
  plan: Plan.nullable(),
  subscriptionStatus: SubscriptionStatus,
  trialEndsAt: z.iso.datetime(),
  /** End of the paid period (ACTIVE, CANCELLED, GRACE); null on trial. */
  currentPeriodEnd: z.iso.datetime().nullable(),
  /** Last day of grace after a failed renewal (GRACE only). */
  graceUntil: z.iso.datetime().nullable(),
  /**
   * Admins, in a trial's last 7 days, when the firm stores more than the plan after the trial
   * allows (the one paid for, else the cheapest): what to free. Null otherwise.
   */
  trialStorage: z
    .object({
      plan: z.enum(['SOLO', 'CHAMBERS', 'FIRM', 'PRO']),
      usedBytes: z.number().int(),
      limitBytes: z.number().int(),
    })
    .nullable(),
  onboardingCompleted: z.boolean(),
  /** Admins have made two-step login compulsory for every member. */
  requireTwoStep: z.boolean(),
  membership: z.object({ id: z.string(), role: Role }),
  /** Invoices: FULL (Admins, Lawyers), BILLING / PAYMENTS (Staff, when an Admin allows it) or NONE. */
  invoiceAccess: z.enum(['FULL', 'BILLING', 'PAYMENTS', 'NONE']),
  /** Set while the firm is closed: the app shows the closed screen instead of the firm. */
  closed: z
    .object({
      closedAt: z.iso.datetime(),
      closedByName: z.string().nullable(),
      /** Records and files are deleted for good after this. */
      purgeAfter: z.iso.datetime(),
    })
    .nullable(),
});
export type CurrentFirmResponse = z.infer<typeof CurrentFirmResponse>;

export const SessionInfo = z.object({
  id: z.string(),
  current: z.boolean(),
  device: z.string(),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  /** Names of the firms this session is signed in to. */
  firms: z.array(z.string()),
});
export type SessionInfo = z.infer<typeof SessionInfo>;
export const SessionsResponse = z.object({ sessions: z.array(SessionInfo) });
export type SessionsResponse = z.infer<typeof SessionsResponse>;

/** A browser that skips the two-step code for 30 days ("Trust this device"). */
export const TrustedDeviceInfo = z.object({
  id: z.string(),
  /** The browser making this request. */
  current: z.boolean(),
  device: z.string(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type TrustedDeviceInfo = z.infer<typeof TrustedDeviceInfo>;
export const TrustedDevicesResponse = z.object({ devices: z.array(TrustedDeviceInfo) });
export type TrustedDevicesResponse = z.infer<typeof TrustedDevicesResponse>;

// ───────────── Errors ─────────────

/** Machine-readable error codes the web app reacts to. Messages are for people. */
export const ErrorCode = z.enum([
  'VALIDATION',
  'INVALID_CREDENTIALS',
  'UNAUTHENTICATED',
  'EMAIL_NOT_VERIFIED',
  'NO_FIRM_ACCESS',
  'FIRM_NOT_FOUND',
  'CODE_INVALID',
  'CODE_EXPIRED',
  'CODE_LOCKED',
  'RESEND_TOO_SOON',
  'INVITE_LIMIT',
  'SLUG_TAKEN',
  'RATE_LIMITED',
  'NOT_FOUND',
  'FORBIDDEN',
  'INTERNAL',
  'SEAT_LIMIT',
  'STORAGE_LIMIT',
  'LAST_ADMIN',
  'ALREADY_MEMBER',
  'ALREADY_INVITED',
  'INVITE_INVALID',
  'INVITE_WRONG_ACCOUNT',
  'ACCOUNT_EXISTS',
  'REASSIGN_REQUIRED',
  'CONFLICT',
  'SUBSCRIPTION_EXPIRED',
  'PLAN_REQUIRED',
  'SEATS_TO_FREE',
  'PAYMENT_FAILED',
  'TWO_STEP_REQUIRED',
  'FIRM_CLOSED',
  'TOO_MANY_ACCOUNTS',
  // A member whose session hasn't signed in to this firm: password (and code) first.
  'FIRM_SIGN_IN_REQUIRED',
  // Case update link (28 Dec 2026): the link no longer works; the 30-minute visit ended.
  'LINK_GONE',
  'VISIT_ENDED',
  'EMAIL_FAILED',
  // Storage packs (29 Dec 2026): the firm can't buy one now; or it would pass the 1 TB cap.
  'PACK_UNAVAILABLE',
  'PACK_LIMIT',
  // Online payment isn't open yet (PAYMENTS_DRIVER=off, 30 Dec 2026).
  'PAYMENTS_UNAVAILABLE',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiError = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    fields: z.record(z.string(), z.array(z.string())).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;

export const LOGIN_ERROR_MESSAGE = 'Email or password is incorrect.';
