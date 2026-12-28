'use client';
import type { PushStatus, PushSubscribeBody } from '@gaskiya/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '@/lib/api';

/**
 * The installable app and push on this device (decided 28 Dec 2026). Each firm's address has its
 * own service worker and push subscription; nothing here is shared between firms.
 */

/** The browser's install offer (Chrome, Edge, Android). Fires once, early, so it's kept here. */
interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let installPrompt: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // our own "Install Gaskiya" card asks instead
    installPrompt = e as InstallPrompt;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    changed();
  });
}

export function useInstallPrompt(): InstallPrompt | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => installPrompt,
    () => null,
  );
}

export async function install(): Promise<boolean> {
  if (!installPrompt) return false;
  await installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice;
  installPrompt = null;
  changed();
  return outcome === 'accepted';
}

/** Running as the installed app (home screen), not in a browser tab. */
export function isInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone and iPad (iPadOS says "Macintosh" but has touch). */
export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

/**
 * What this device can do about push:
 * - unsupported: this browser has no web push.
 * - install-first: an iPhone in Safari; push works once Gaskiya is on the home screen.
 * - blocked: notifications were refused for this site in the browser's settings.
 * - ready: can be turned on (or is on).
 */
export type PushSupport = 'unsupported' | 'install-first' | 'blocked' | 'ready';

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported';
  const hasPush =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isIos() && !isInstalled()) return 'install-first';
  if (!hasPush || !window.isSecureContext) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return 'ready';
}

/** Registers the service worker on firm pages. Safe to call on every page load. */
export function useServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }, []);
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** This browser's current subscription on this firm's address, if any. */
export async function browserSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/**
 * "Turn on for this device": asks the browser for permission, subscribes with the server's key,
 * and gives the subscription to the API. Throws a plain-words Error when it can't.
 */
export async function turnOnPush(publicKey: string): Promise<PushStatus> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted')
    throw new Error(
      permission === 'denied'
        ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.'
        : 'Allow notifications when your browser asks, to get hearing reminders here.',
    );
  const reg =
    (await navigator.serviceWorker.getRegistration('/')) ??
    (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
  await navigator.serviceWorker.ready;
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Made with another key (the server's keys changed): start again.
  if (sub && sub.options.applicationServerKey) {
    const old = new Uint8Array(sub.options.applicationServerKey);
    if (old.length !== key.length || old.some((b, i) => b !== key[i])) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const json = sub.toJSON() as PushSubscribeBody;
  return api<PushStatus>('/notifications/push/subscribe', {
    body: { endpoint: json.endpoint, keys: json.keys },
  });
}

/** Removing this device: the browser forgets the subscription too. Other devices are API-only. */
export async function forgetThisBrowser(): Promise<void> {
  const sub = await browserSubscription();
  await sub?.unsubscribe().catch(() => undefined);
}
