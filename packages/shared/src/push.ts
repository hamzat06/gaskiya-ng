import { z } from 'zod';

/**
 * Web push to an installed app or a browser (decided 28 Dec 2026). A person turns it on per
 * device, per firm address (browsers tie a subscription to one web address). Free on every plan.
 */

/** One device that gets this firm's push notifications. Never carries the push address. */
export const PushDevice = z.object({
  id: z.string(),
  /** "Chrome on Android" */
  label: z.string(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  /** The device this request came from (same browser session). */
  thisDevice: z.boolean(),
});
export type PushDevice = z.infer<typeof PushDevice>;

export const PushStatus = z.object({
  /** Push can be turned on (the server has its keys). */
  available: z.boolean(),
  /** The server's public key, for the browser's subscribe call. Null while unavailable. */
  publicKey: z.string().nullable(),
  devices: z.array(PushDevice),
  /** Case names on the lock screen. Off by default. */
  showCaseNames: z.boolean(),
});
export type PushStatus = z.infer<typeof PushStatus>;

const b64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/, 'Not a push key');

/** What the browser's PushSubscription.toJSON() gives. */
export const PushSubscribeBody = z.object({
  endpoint: z.url({ protocol: /^https?$/ }).max(2000),
  keys: z.object({ p256dh: b64url.max(200), auth: b64url.max(100) }),
});
export type PushSubscribeBody = z.input<typeof PushSubscribeBody>;

export const PushPreferencesBody = z.object({ showCaseNames: z.boolean() });
export type PushPreferencesBody = z.infer<typeof PushPreferencesBody>;

/** What a notification carries to the service worker. `url` is a path on the firm's address. */
export const PushPayload = z.object({
  title: z.string(),
  body: z.string(),
  url: z.string().startsWith('/'),
  /** Same tag replaces an older notification instead of stacking. */
  tag: z.string(),
});
export type PushPayload = z.infer<typeof PushPayload>;

/** "Send a test" (Settings → Notifications). */
export const PUSH_TEST = {
  title: 'Gaskiya',
  body: 'Push notifications are on for this device.',
  url: '/settings/notifications',
} as const;
