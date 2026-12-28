import { z } from 'zod';
import { NotificationChannel } from './search.js';

/**
 * Notification settings (SPEC "Notification settings", Phase 2, approved 28 Dec 2026).
 * Each person picks channels and timing; Admins switch client updates on for the firm.
 */

export const REMINDER_TIMINGS = ['DAY_BEFORE', 'MORNING_OF'] as const;
export const ReminderTiming = z.enum(REMINDER_TIMINGS);
export type ReminderTiming = z.infer<typeof ReminderTiming>;
export const REMINDER_TIMING_LABEL: Record<ReminderTiming, string> = {
  DAY_BEFORE: 'The day before (about 24 hours ahead)',
  MORNING_OF: 'The morning of (7:00 am)',
};

export const CHANNEL_LABEL: Record<NotificationChannel, string> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  WHATSAPP: 'WhatsApp',
};

/** What everyone gets until they choose: email, both the day before and the morning of. */
export const DEFAULT_CHANNELS: NotificationChannel[] = ['EMAIL'];
export const DEFAULT_TIMING: ReminderTiming[] = ['DAY_BEFORE', 'MORNING_OF'];

const unique = <T>(a: T[]) => [...new Set(a)];

export const NotificationPreferencesBody = z.object({
  channels: z
    .array(NotificationChannel)
    .min(1, 'Choose at least one way to reach you')
    .max(3)
    .transform(unique),
  timing: z.array(ReminderTiming).min(1, 'Choose when to be reminded').max(2).transform(unique),
});
export type NotificationPreferencesBody = z.input<typeof NotificationPreferencesBody>;

/** Admin-only firm switches (decided 28 Dec 2026). */
export const ClientUpdatesSettingsBody = z.object({
  /** "Send updates to clients". Off by default. */
  clientUpdates: z.boolean(),
  /** "Staff assigned to the case can send updates". Off by default; needs clientUpdates. */
  staffCanSend: z.boolean(),
});
export type ClientUpdatesSettingsBody = z.infer<typeof ClientUpdatesSettingsBody>;

export const NotificationSettingsResponse = z.object({
  /** Channels that can send right now (CLAUDE.md "Notification channels"). */
  available: z.array(NotificationChannel),
  channels: z.array(NotificationChannel),
  timing: z.array(ReminderTiming),
  /** The phone on the person's account (SMS and WhatsApp go there). */
  phone: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  /** Admins only; null for Lawyers and Staff. */
  firm: ClientUpdatesSettingsBody.nullable(),
});
export type NotificationSettingsResponse = z.infer<typeof NotificationSettingsResponse>;

// ───────────── Telling a client about a hearing ─────────────

/**
 * Whether this person can tell the case's client about a hearing:
 * - OFF: the firm hasn't switched client updates on (the tick isn't shown).
 * - NOT_ALLOWED: their role can't send (Staff, unless the Admin allowed it). Not shown either.
 * - NO_CONSENT: the client hasn't agreed to receive updates (tick shown, disabled).
 * - NO_CONTACT: the client has no email (or phone, once SMS is on) (tick shown, disabled).
 */
export const ClientUpdateBlock = z.enum(['OFF', 'NOT_ALLOWED', 'NO_CONSENT', 'NO_CONTACT']);
export type ClientUpdateBlock = z.infer<typeof ClientUpdateBlock>;

export const ClientUpdateStatus = z.object({
  blocked: ClientUpdateBlock.nullable(),
  client: z.object({ id: z.string(), name: z.string() }),
  /** How the client would be reached: email, plus SMS / WhatsApp once on. */
  channels: z.array(NotificationChannel),
});
export type ClientUpdateStatus = z.infer<typeof ClientUpdateStatus>;

export const CLIENT_UPDATE_BLOCK_TEXT: Record<'NO_CONSENT' | 'NO_CONTACT', string> = {
  NO_CONSENT: 'Mark this client as agreeing to updates first',
  NO_CONTACT: 'Add the client’s email address first',
};

export const TellClientResponse = z.object({
  channels: z.array(NotificationChannel),
  toldAt: z.iso.datetime(),
});
export type TellClientResponse = z.infer<typeof TellClientResponse>;
