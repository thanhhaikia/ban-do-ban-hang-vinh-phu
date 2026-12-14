/* Siri Nono service worker (V4.9.2): shows order alerts for shop owners. It caches nothing and does not
   touch page requests, so pages, prices and orders always come from the server. */
'use strict';

// only the shop's own pages, never a link to somewhere else
const SAFE_URL = /^\/\?(merchant=1|merchantOrder=[A-Za-z0-9_-]{1,40}|merchantErrand=[A-Za-z0-9_-]{1,40})$/;
const safeUrl = (u) => (typeof u === 'string' && SAFE_URL.test(u) ? u : '/?merchant=1');
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch (_) {
    d = {};
  }
  const title = clip(d.title, 80) || 'Siri Nono';
  const options = {
    body: clip(d.body, 200) || 'Cửa hàng có đơn mới. Mở Kênh Chủ Shop để xem.',
    icon: '/assets/icon-192.png',
    tag: clip(d.tag, 64) || 'siri-order',
    renotify: true,
    data: { url: safeUrl(d.url) }
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = safeUrl(e.notification.data && e.notification.data.url);
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (mine) {
        // the open page checks the signed-in shop before showing anything
        mine.postMessage({ type: 'siri:open', url });
        return mine.focus();
      }
      return self.clients.openWindow(url);
    })()
  );
});
