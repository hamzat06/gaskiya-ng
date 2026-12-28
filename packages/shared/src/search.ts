import { z } from 'zod';
import { AnyPassword, Email, FullName, NewPassword } from './auth.js';
import { optionalPhone, optionalText } from './cases.js';
import { CaseStatus, ClientType, DocumentType, PartyRole } from './enums.js';

// ───────────── Search (top bar) ─────────────

export const SearchQuery = z.object({
  q: z.string().trim().min(2, 'Type at least 2 letters').max(100),
});
export type SearchQuery = z.input<typeof SearchQuery>;

/**
 * Snippets from inside documents mark the matched words with these two characters, so the web
 * app can highlight them without ever rendering HTML from a document.
 */
export const MARK_START = '';
export const MARK_END = '';

export const SearchResponse = z.object({
  cases: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      suitNumber: z.string().nullable(),
      status: CaseStatus,
      clientName: z.string(),
      /** Set when the case was found through one of its parties. */
      matchedParty: z.string().nullable(),
    }),
  ),
  clients: z.array(
    z.object({ id: z.string(), name: z.string(), type: ClientType, phone: z.string().nullable() }),
  ),
  documents: z.array(
    z.object({
      id: z.string(),
      caseId: z.string(),
      caseTitle: z.string(),
      fileName: z.string(),
      docType: DocumentType,
      mimeType: z.string(),
      /** A few words around the match inside the file, or null when the name matched. */
      snippet: z.string().nullable(),
    }),
  ),
});
export type SearchResponse = z.infer<typeof SearchResponse>;

// ───────────── Conflict check ─────────────

export const ConflictQuery = z.object({
  name: z.string().trim().min(2, 'Type at least 2 letters').max(120),
});
export type ConflictQuery = z.input<typeof ConflictQuery>;

export const Closeness = z.enum(['EXACT', 'VERY_CLOSE', 'POSSIBLE']);
export type Closeness = z.infer<typeof Closeness>;
export const CLOSENESS_LABEL: Record<Closeness, string> = {
  EXACT: 'Exact match',
  VERY_CLOSE: 'Very close',
  POSSIBLE: 'Possible match',
};

export const ConflictMatch = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('CLIENT'),
    id: z.string(),
    name: z.string(),
    closeness: Closeness,
    type: ClientType,
    phone: z.string().nullable(),
    trashed: z.boolean(),
  }),
  z.object({
    kind: z.literal('PARTY'),
    id: z.string(),
    name: z.string(),
    closeness: Closeness,
    role: PartyRole,
    /** Null when the case is one the person isn't assigned to (decision 2, 2 Jan). */
    case: z
      .object({
        id: z.string(),
        title: z.string(),
        suitNumber: z.string().nullable(),
        status: CaseStatus,
        trashed: z.boolean(),
      })
      .nullable(),
  }),
]);
export type ConflictMatch = z.infer<typeof ConflictMatch>;

export const ConflictResponse = z.object({
  name: z.string(),
  matches: z.array(ConflictMatch),
  /** True when there were more matches than shown. */
  hasMore: z.boolean(),
});
export type ConflictResponse = z.infer<typeof ConflictResponse>;

// ───────────── Onboarding ─────────────

export const OnboardingStepKey = z.enum(['CLIENT', 'CASE', 'HEARING', 'INVITE', 'NOTIFICATIONS']);
export type OnboardingStepKey = z.infer<typeof OnboardingStepKey>;

export const OnboardingResponse = z.object({
  /** True once dismissed or finished: the dashboard stops showing the checklist. */
  completed: z.boolean(),
  steps: z.array(z.object({ key: OnboardingStepKey, done: z.boolean() })),
});
export type OnboardingResponse = z.infer<typeof OnboardingResponse>;

// ───────────── Notifications ─────────────

export const NotificationChannel = z.enum(['EMAIL', 'SMS', 'WHATSAPP']);
export type NotificationChannel = z.infer<typeof NotificationChannel>;

export const ChannelsResponse = z.object({
  /** Channels that can send right now. SMS and WhatsApp join when Termii is switched on. */
  channels: z.array(NotificationChannel),
  /** When this member last confirmed their notification settings (onboarding). */
  reviewedAt: z.iso.datetime().nullable(),
});
export type ChannelsResponse = z.infer<typeof ChannelsResponse>;

// ───────────── Firm settings ─────────────

export const BRAND_COLOUR = /^#[0-9A-Fa-f]{6}$/;

export const FirmProfile = z.object({
  name: z.string(),
  slug: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  nbaNumber: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  logoUrl: z.string().nullable(),
  brandColour: z.string().nullable(),
});
export type FirmProfile = z.infer<typeof FirmProfile>;

export const UpdateFirmBody = z.object({
  name: z.string().trim().min(2, 'Enter the firm name').max(120),
  email: Email,
  phone: optionalPhone,
  nbaNumber: optionalText(40),
  address: optionalText(200),
  city: optionalText(80),
  state: optionalText(40),
  brandColour: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v.toUpperCase() : null))
    .refine((v) => v === null || BRAND_COLOUR.test(v), 'Pick a colour like #047857')
    .refine(
      (v) =>
        v === null || !BRAND_COLOUR.test(v) || contrastWithWhite(v) >= MIN_FIRM_COLOUR_CONTRAST,
      'This colour is too light to show on white paper. Pick a darker one.',
    ),
});
export type UpdateFirmBody = z.input<typeof UpdateFirmBody>;

// ───────────── Closing a firm ─────────────

/** Days a closed firm can still be reopened before its records are deleted for good. */
export const FIRM_CLOSE_DAYS = 30;

export const CloseFirmBody = z.object({
  /** The firm's name, typed out, so it can't be closed by a slip. Compared ignoring case and spaces. */
  firmName: z.string().trim().min(1, 'Type the firm’s name'),
  password: z.string().min(1, 'Enter your password'),
});
export type CloseFirmBody = z.input<typeof CloseFirmBody>;

export const ReopenFirmBody = z.object({
  password: z.string().min(1, 'Enter your password'),
});
export type ReopenFirmBody = z.input<typeof ReopenFirmBody>;

export const MAX_LOGO_BYTES = 1024 * 1024;
export const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp';

// ───────────── Your account ─────────────

export const UpdateProfileBody = z.object({ fullName: FullName, phone: optionalPhone });
export type UpdateProfileBody = z.input<typeof UpdateProfileBody>;

export const ChangePasswordBody = z.object({
  currentPassword: AnyPassword,
  newPassword: NewPassword,
});
export type ChangePasswordBody = z.input<typeof ChangePasswordBody>;

/** Step 1: a code goes to the new address. Step 2: the code switches the sign-in email. */
export const ChangeEmailBody = z.object({ newEmail: Email, password: AnyPassword });
export type ChangeEmailBody = z.input<typeof ChangeEmailBody>;
export const ConfirmEmailChangeBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type ConfirmEmailChangeBody = z.input<typeof ConfirmEmailChangeBody>;

/**
 * Text on a brand-coloured surface: white or Deep Evergreen, whichever reads better
 * (WCAG relative luminance). Keeps any colour an Admin picks legible.
 */
export function textOnColour(hex: string): '#FFFFFF' | '#012821' {
  const l = luminance(hex);
  const contrast = (a: number, b2: number) => (Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05);
  const evergreen = 0.0163; // relative luminance of #012821
  return contrast(l, 1) >= contrast(l, evergreen) ? '#FFFFFF' : '#012821';
}

/** WCAG relative luminance of a `#RRGGBB` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio of a `#RRGGBB` colour against white (1 to 21). */
export function contrastWithWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

/**
 * A firm colour must show up on white (the tile on light pages, invoices later): at least the
 * WCAG 3:1 for large text and graphics.
 */
export const MIN_FIRM_COLOUR_CONTRAST = 3;
