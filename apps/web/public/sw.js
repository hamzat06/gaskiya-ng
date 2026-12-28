/*
 * Gaskiya's service worker (decided 28 Dec 2026). It does three things only:
 * 1. shows push notifications (hearing reminders) sent by the API;
 * 2. opens the right page when one is tapped;
 * 3. shows a small offline page when there's no connection.
 * It never stores firm pages or data: client information must not stay on a shared or lost phone.
 * Each firm's address ({slug}.gaskiya.ng) has its own copy, scope and notifications.
 */
const VERSION = 'gaskiya-sw-2';
const OFFLINE = '/offline.html';
const KEEP = [OFFLINE, '/app/icon-192.png', '/app/badge-96.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll(KEEP))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Page loads go to the network as usual; only when that fails is the offline page shown.
// The few files kept above come from the worker's own copy (the icon on notifications offline).
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && KEEP.includes(url.pathname)) {
    event.respondWith(caches.match(event.request).then((r) => r || fetch(event.request)));
    return;
  }
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(OFFLINE).then((r) => r || Response.error())),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' ? data.title : 'Gaskiya';
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      icon: '/app/icon-192.png',
      badge: '/app/badge-96.png',
      data: { url },
    }),
  );
});

// Tapping opens the page on this firm's address: an open Gaskiya window is reused if there is one.
// Not signed in to the firm? The app shows "Sign in to {firm}" and then this page.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = (event.notification.data && event.notification.data.url) || '/';
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      for (const client of list) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        if ('navigate' in client) return client.navigate(target);
        return undefined;
      }
      return self.clients.openWindow(target);
    }),
  );
});
