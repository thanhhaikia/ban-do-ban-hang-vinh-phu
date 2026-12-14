/* Siri Nono service worker (V4.9.3): shows order alerts for shop owners. It caches nothing and does not
   touch page requests, so pages, prices and orders always come from the server. */
'use strict';

// only the shop's own pages, never a link to somewhere else
const SAFE_URL = /^\/\?(merchant=1|merchantOrder=[A-Za-z0-9_-]{1,40}|merchantErrand=[A-Za-z0-9_-]{1,40})$/;
const safeUrl = (u) => (typeof u === 'string' && SAFE_URL.test(u) ? u : '/?merchant=1');
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const PLAIN = { title: 'Siri Nono', body: 'Cửa hàng có thông báo mới. Mở Kênh Chủ Shop để xem.', url: '/?merchant=1' };

// the page writes the registration this browser belongs to (IndexedDB is shared with the page)
// a slow or broken IndexedDB counts as "not this device": the plain text is shown
function ownDevice() {
  let timer;
  const late = new Promise((r) => (timer = setTimeout(() => r(null), 1500)));
  return Promise.race([readDevice(), late]).finally(() => clearTimeout(timer));
}
function readDevice() {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open('siri-push', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => resolve(null);
      r.onsuccess = () => {
        const db = r.result;
        try {
          const g = db.transaction('kv', 'readonly').objectStore('kv').get('device');
          g.onsuccess = () => {
            db.close();
            resolve(g.result || null);
          };
          g.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch (_) {
          db.close();
          resolve(null);
        }
      };
    } catch (_) {
      resolve(null);
    }
  });
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch (_) {
    d = {};
  }
  e.waitUntil(
    (async () => {
      // written for another registration than the one this browser now belongs to: no order details, no order link
      const mine = typeof d.d === 'string' && d.d !== '' && d.d === (await ownDevice());
      const v = mine ? d : PLAIN;
      return self.registration.showNotification(clip(v.title, 80) || PLAIN.title, {
        body: clip(v.body, 200) || PLAIN.body,
        icon: '/assets/icon-192.png',
        tag: clip(d.tag, 64) || 'siri-order',
        renotify: true,
        data: { url: safeUrl(v.url) }
      });
    })()
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = safeUrl(e.notification.data && e.notification.data.url);
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // the shop's page, never the Admin page; a visible one first
      const pages = wins.filter((w) => {
        const u = new URL(w.url);
        return u.origin === self.location.origin && !/^\/admin/.test(u.pathname);
      });
      const mine = pages.find((w) => w.focused) || pages.find((w) => w.visibilityState === 'visible') || pages[0];
      if (mine) {
        // the open page checks the signed-in shop before showing anything
        mine.postMessage({ type: 'siri:open', url });
        return mine.focus();
      }
      return self.clients.openWindow(url);
    })()
  );
});
