'use strict';

/**
 * Web Push order alerts for shop owners (V4.9.0): the browser of the shop owner's phone or computer gets a
 * notification, no chat app or bot needed.
 *
 * - A shop may register up to MAX_DEVICES browsers. A browser (its push endpoint) belongs to one shop only:
 *   registering it for another shop removes it from the first, so a shared phone never shows another shop's orders.
 * - A registration belongs to the shop's password (tokenVersion) and to this server's VAPID key: changing either,
 *   suspending the shop, Admin removing it, or a restore ends it, and the shop registers again.
 * - The server only ever connects to the push services of Google, Apple, Mozilla and Microsoft, over HTTPS on
 *   port 443, to a public address checked at connection time, and never follows a redirect.
 * - Alerts use the same outbox as the chat apps (written in the order's save, sent by a background worker),
 *   one row per device. Web Push is not part of the Telegram/Zalo hand-over: "accepted by the push service"
 *   does not mean the phone showed it, so every registered device simply gets its own copy.
 * - The lock screen shows "new order" only, unless the shop chose to show the order code and total.
 * - Endpoints and keys never leave the server (API answers, Admin, audit log).
 */
const crypto = require('crypto');
const dns = require('dns');
const https = require('https');
const net = require('net');
const webpushLib = require('web-push');
const { loadDb, saveDb } = require('./store');
const { isDevMode } = require('./config');

const NAME = 'webpush';
const MAX_DEVICES = 5;
const MAX_ATTEMPTS = 8;
const MAX_AGE_MS = 24 * 3600 * 1000;
const KEEP_DONE_MS = 14 * 24 * 3600 * 1000;
const LEASE_MS = 60 * 1000;
const HTTP_TIMEOUT_MS = 8000;
const MAX_ENDPOINT = 1024;
const EVENTS = { ORDER_CREATED: 'ORDER_NEW', ERRAND_NEW: 'ERRAND_NEW' };
const PAY_LABEL = { CASH_COD: 'Tiền mặt khi nhận hàng', TRANSFER_ON_DELIVERY: 'Chuyển khoản khi nhận hàng', VIETQR_NOW: 'VietQR trả trước' };
// jmt17.google.com: Chromium's staging endpoint, handed out by every non-stable Chrome (Beta, Dev, Canary, Chrome for Testing);
// stable Chrome uses fcm.googleapis.com. Only that one host, not *.google.com
const EXACT_HOSTS = ['fcm.googleapis.com', 'jmt17.google.com', 'updates.push.services.mozilla.com'];
const SUFFIX_HOSTS = ['.push.apple.com', '.notify.windows.com'];

const env = (k) => String(process.env[`WEBPUSH_${k}`] || '').trim();
const nowIso = () => new Date().toISOString();
const vnd = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const shopOk = (s) => !!s && s.active !== false && (s.verificationStatus || 'approved') === 'approved';
const tvOf = (s) => Number(s && s.tokenVersion) || 0;

// ---- what may be stored and connected to ----
const b64u = (s, len) => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(s) || s.length > 200) return null;
  const b = Buffer.from(s.replace(/=+$/, ''), 'base64url');
  return b.length === len ? b : null;
};

function hostAllowed(host) {
  if (typeof host !== 'string' || !host || host !== host.toLowerCase() || host.endsWith('.') || net.isIP(host)) return false;
  if (EXACT_HOSTS.includes(host)) return true;
  return SUFFIX_HOSTS.some((s) => host.endsWith(s) && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host.slice(0, -s.length)));
}

// https://<allowed host>/<path>: no user, no port, no fragment, nothing the URL parser would rewrite
function endpointOk(ep) {
  if (typeof ep !== 'string' || !ep || ep.length > MAX_ENDPOINT || /[\s\u0000-\u001f\u007f\\]/.test(ep)) return false;
  const m = /^https:\/\/([^/?#]+)(\/[^#]*)$/.exec(ep);
  if (!m || /[@:]/.test(m[1])) return false;
  let u;
  try {
    u = new URL(ep);
  } catch (_) {
    return false;
  }
  return u.protocol === 'https:' && u.port === '' && !u.username && !u.password && u.hostname === m[1] && hostAllowed(u.hostname);
}

// a point that is really on the P-256 curve: anything else would only fail later, at every order
const probe = crypto.createECDH('prime256v1');
probe.generateKeys();
function onCurve(p) {
  try {
    probe.computeSecret(p);
    return true;
  } catch (_) {
    return false;
  }
}

function subscriptionOk(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || !endpointOk(s.endpoint)) return false;
  const k = s.keys;
  if (!k || typeof k !== 'object') return false;
  const p = b64u(k.p256dh, 65);
  return !!p && p[0] === 4 && onCurve(p) && !!b64u(k.auth, 16);
}

const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]) blocked.addSubnet(a, n, 'ipv6');
function isPublicIp(addr) {
  const t = net.isIP(String(addr || ''));
  if (!t) return false;
  // IPv4-mapped IPv6 (::ffff:a.b.c.d / ::ffff:7f00:1) is refused outright; the BlockList would also apply its
  // IPv6 rules to plain IPv4 addresses if the mapped range were listed there
  if (t === 6 && /^(0{0,4}:){0,5}:?ffff:/i.test(String(addr).replace(/^::/, '0:0:0:0:0:'))) return false;
  try {
    return !blocked.check(addr, t === 4 ? 'ipv4' : 'ipv6');
  } catch (_) {
    return false;
  }
}

// used by the connection itself: the address checked is the address connected to (no second lookup)
function safeLookup(hostname, options, cb) {
  if (typeof options === 'function') {
    cb = options;
    options = {};
  }
  const refuse = () => {
    const e = new Error('UNSAFE_ADDRESS');
    e.code = 'UNSAFE_ADDRESS';
    cb(e);
  };
  if (!hostAllowed(hostname)) return refuse();
  dns.lookup(hostname, { all: true, family: (options && options.family) || 0 }, (err, addrs) => {
    if (err) return cb(err);
    if (!Array.isArray(addrs) || !addrs.length || addrs.some((x) => !isPublicIp(x.address))) return refuse();
    if (options && options.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}
const agent = new https.Agent({ lookup: safeLookup, keepAlive: false, maxSockets: 8 });

// ---- configuration ----
const keys = () => ({ pub: env('VAPID_PUBLIC'), priv: env('VAPID_PRIVATE'), subject: env('SUBJECT') });
const subjectOk = (s) => /^mailto:[^@\s<>]+@([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s) || /^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(s);
// the private key must be the one the public key came from (two keys pasted from different pairs never work)
let pairSeen = { id: '', ok: false };
function pairOk(pub, priv) {
  const id = sha(`${pub.toString('hex')}:${priv.toString('hex')}`);
  if (pairSeen.id !== id) {
    let ok = false;
    try {
      const e = crypto.createECDH('prime256v1');
      e.setPrivateKey(priv);
      ok = e.getPublicKey().equals(pub);
    } catch (_) {}
    pairSeen = { id, ok };
  }
  return pairSeen.ok;
}
const keysPresent = () => !!(env('VAPID_PUBLIC') || env('VAPID_PRIVATE'));
function configured() {
  const k = keys();
  const p = b64u(k.pub, 65);
  const q = b64u(k.priv, 32);
  return !!p && p[0] === 4 && !!q && subjectOk(k.subject) && pairOk(p, q);
}
// tests and development never reach a real push service unless a transport is injected
let transport = null;
const enabled = () => !/^(0|false|off|no)$/i.test(env('ENABLED'));
const canSend = () => enabled() && configured() && (!!transport || !isDevMode());
// empty means no shop; '*' is the written decision to open it to every approved shop
const pilotShops = () => env('PILOT_SHOPS').split(',').map((x) => x.trim()).filter(Boolean);
const shopAllowed = (shopId) => pilotShops().includes('*') || pilotShops().includes(shopId);
// registrations made with another key cannot be used with this one
const vapidFp = () => sha(`vapid:${keys().pub}`).slice(0, 16);

const shopOf = (db, id) => (db.shops || []).find((s) => s.id === id);
function allSubs(db) {
  db.pushSubscriptions = Array.isArray(db.pushSubscriptions) ? db.pushSubscriptions : [];
  return db.pushSubscriptions;
}
function allOutbox(db) {
  db.telegramOutbox = Array.isArray(db.telegramOutbox) ? db.telegramOutbox : [];
  return db.telegramOutbox;
}
const rows = (db) => allOutbox(db).filter((m) => m.channel === NAME);
const subsOf = (db, shopId) => allSubs(db).filter((s) => s.shopId === shopId);
const subLive = (db, s) => {
  const shop = s && shopOf(db, s.shopId);
  return !!s && shopOk(shop) && shopAllowed(s.shopId) && Number(s.tv) === tvOf(shop) && s.vapidFp === vapidFp();
};
function removeSubs(db, pred) {
  const before = allSubs(db).length;
  db.pushSubscriptions = allSubs(db).filter((s) => !pred(s));
  return before - db.pushSubscriptions.length;
}

let audit = () => {};

// ---- what the notification says ----
function buildPayload(db, event, rec, shopId) {
  const shop = shopOf(db, shopId) || {};
  const details = shop.pushDetails === true && !!rec;
  if (event === 'TEST') return { title: 'Siri Nono', body: 'Thông báo thử: máy này đã nhận được thông báo đơn mới.', url: '/?merchant=1', tag: 'siri-test' };
  if (event === 'ERRAND_NEW') {
    return details
      ? { title: 'Siri Nono: Đi chợ hộ mới', body: `Yêu cầu #${rec.code}${rec.budget ? ` · ngân sách ${vnd(rec.budget)}` : ''}`, url: `/?merchantErrand=${encodeURIComponent(rec.code)}` }
      : { title: 'Siri Nono', body: 'Cửa hàng có yêu cầu Đi chợ hộ mới. Mở Kênh Chủ Shop để xem.', url: '/?merchant=1' };
  }
  return details
    ? { title: 'Siri Nono: Đơn hàng mới', body: `Đơn #${rec.orderCode} · ${vnd(rec.totalAmount)} · ${PAY_LABEL[rec.paymentMethod] || 'Khác'}`, url: `/?merchantOrder=${encodeURIComponent(rec.orderCode)}` }
    : { title: 'Siri Nono', body: 'Cửa hàng có đơn mới. Mở Kênh Chủ Shop để xem.', url: '/?merchant=1' };
}
// one notification per order on the phone: a repeat replaces it instead of piling up
const topicOf = (key) => crypto.createHash('sha256').update(key).digest('base64url').slice(0, 32);

// what the phone shows is decided when it is sent, with the shop's choice at that moment; the stored row never holds
// the order code or total
// `d` names the device it was written for: the service worker shows only the plain text when this browser now
// belongs to another registration (signed out, other shop)
function payloadFor(db, m) {
  if (m.event === 'TEST') return JSON.stringify({ ...JSON.parse(m.payload), d: m.subId });
  const rec = m.event === 'ORDER_NEW'
    ? (db.orders || []).find((o) => o.orderCode === m.orderCode && o.shopId === m.shopId)
    : (db.errands || []).find((e) => e.code === m.orderCode && e.shopId === m.shopId);
  return JSON.stringify({ ...buildPayload(db, m.event, rec || null, m.shopId), tag: m.topic, d: m.subId });
}

function push(db, shopId, sub, event, code, payload) {
  const dedupeKey = event === 'TEST' ? `TEST:${NAME}:${shopId}:${sub.id}:${Date.now()}` : `${event}:${NAME}:${shopId}:${sub.id}:${code}`;
  const dup = rows(db).find((m) => m.dedupeKey === dedupeKey);
  if (dup) return dup;
  const topic = topicOf(event === 'TEST' ? dedupeKey : `${event}:${shopId}:${code}`);
  const row = { id: `wpo_${crypto.randomBytes(8).toString('hex')}`, channel: NAME, dedupeKey, shopId, subId: sub.id, sv: Number(sub.sv) || 0, event, orderCode: code || '', payload: JSON.stringify({ ...payload, tag: payload.tag || topic }), topic, status: 'PENDING', attempts: 0, nextAt: nowIso(), leaseUntil: null, sendingAt: null, lastError: null, createdAt: nowIso(), updatedAt: nowIso() };
  allOutbox(db).push(row);
  return row;
}

// called with the order, before it is saved: one row per registered device of the shop
function enqueueForNotification(db, notif) {
  try {
    if (!canSend()) return [];
    const event = notif && notif.recipientType === 'SHOP' && EVENTS[notif.type];
    if (!event) return [];
    const shopId = notif.recipientId;
    const rec = event === 'ORDER_NEW' ? (db.orders || []).find((o) => o.id === notif.orderId) : (db.errands || []).find((e) => e.id === notif.orderId);
    if (!rec) return [];
    const code = rec.orderCode || rec.code;
    const payload = buildPayload(db, event, null, shopId);
    return subsOf(db, shopId).filter((s) => subLive(db, s)).map((s) => push(db, shopId, s, event, code, payload));
  } catch (_) {
    return []; // an alert must never break an order
  }
}

function enqueueTest(db, shopId, subId) {
  const payload = buildPayload(db, 'TEST', null, shopId);
  return subsOf(db, shopId).filter((s) => subLive(db, s) && s.id === subId).map((s) => push(db, shopId, s, 'TEST', '', payload));
}

function stale(db, m) {
  const sub = allSubs(db).find((s) => s.id === m.subId);
  if (!sub) return 'DEVICE_REMOVED';
  if (sub.shopId !== m.shopId) return 'DEVICE_MOVED';
  // registered again (new keys, password or server key) after this alert was written: not sent with the new keys
  if ((Number(sub.sv) || 0) !== (Number(m.sv) || 0)) return 'DEVICE_RENEWED';
  if (!subLive(db, sub)) return 'SHOP_OR_DEVICE_INACTIVE';
  return '';
}

// ---- sending ----
function retryAfterMs(h) {
  const v = h && (h['retry-after'] || h['Retry-After']);
  if (v == null) return 0;
  const s = Number(v);
  const ms = Number.isFinite(s) ? s * 1000 : Date.parse(String(v)) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(MAX_AGE_MS, Math.max(30 * 1000, ms)) : 0;
}

// kinds: sent, gone (device unsubscribed), retry, unsure (may have arrived), dead, blocked (address refused)
function classifyError(e) {
  const s = Number(e && e.statusCode) || 0;
  if (s) {
    if (s === 404 || s === 410) return { kind: 'gone', err: `${s} gone` };
    if (s === 429) return { kind: 'retry', err: '429', waitMs: retryAfterMs(e.headers) || 60 * 1000 };
    if (s === 500 || s === 503) return { kind: 'retry', err: `${s}`, waitMs: retryAfterMs(e.headers) };
    if (s >= 400 && s < 500) return { kind: 'dead', err: `${s} refused` };
    return { kind: 'unsure', err: `${s} gateway` };
  }
  const code = String((e && (e.code || (e.cause && e.cause.code))) || '');
  if (code === 'UNSAFE_ADDRESS') return { kind: 'blocked', err: 'UNSAFE_ADDRESS' };
  // encryption refused the keys: nothing went out, and it would fail the same way again
  if (code.startsWith('ERR_CRYPTO_')) return { kind: 'dead', err: `0 ${code} NOT_SENT` };
  // refused before anything was sent: safe to try again
  if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL'].includes(code)) return { kind: 'retry', err: `0 ${code} NOT_SENT` };
  return { kind: 'unsure', err: `0 ${/timeout/i.test(String(e && e.message)) ? 'TIMEOUT' : code || 'NETWORK'}` };
}

const MIN_TTL_S = 30;
const ttlLeft = (m) => Math.floor((MAX_AGE_MS - (Date.now() - Date.parse(m.createdAt))) / 1000);

async function deliver(sub, m, payload) {
  if (!endpointOk(sub.endpoint)) return { kind: 'blocked', err: 'BAD_ENDPOINT' };
  const opts = { TTL: ttlLeft(m), urgency: m.event === 'TEST' ? 'normal' : 'high', topic: m.topic, timeout: HTTP_TIMEOUT_MS };
  const target = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } };
  const k = keys();
  const vapidDetails = { subject: k.subject, publicKey: k.pub, privateKey: k.priv };
  // build (encrypt and sign) first: a failure here happened before anything was sent
  try {
    webpushLib.generateRequestDetails(target, payload, { ...opts, vapidDetails });
  } catch (e) {
    return { kind: 'dead', err: `0 ${String((e && e.code) || 'BAD_REQUEST')} NOT_SENT` };
  }
  try {
    const res = transport ? await transport(target, payload, opts) : await webpushLib.sendNotification(target, payload, { ...opts, agent, vapidDetails });
    const s = Number(res && res.statusCode);
    // 201/202: the push service took it (not proof that the phone showed it)
    if (s >= 200 && s < 300) return { kind: 'sent', status: s };
    return classifyError({ statusCode: s || 0, headers: res && res.headers, code: s ? '' : 'NO_STATUS' });
  } catch (e) {
    return classifyError(e);
  }
}

let running = false;
async function processOutbox() {
  const out = { sent: 0, retried: 0, dead: 0, cancelled: 0 };
  if (running || !canSend()) return out;
  running = true;
  try {
    const now = Date.now();
    let db = loadDb();
    let dirty = false;
    const close = (m, status, err, extra) => {
      Object.assign(m, { status, lastError: err || null, leaseUntil: null, sendingAt: null, updatedAt: nowIso() }, extra || {});
      dirty = true;
    };
    const due = [];
    for (const m of rows(db)) {
      if (m.status !== 'PENDING') continue;
      if (now - Date.parse(m.createdAt) > MAX_AGE_MS) {
        close(m, 'DEAD', 'EXPIRED');
        out.dead += 1;
        continue;
      }
      // the server stopped while this one was being sent: it may have arrived, so it is not sent again
      if (m.sendingAt && !(m.leaseUntil && Date.parse(m.leaseUntil) > now)) {
        close(m, 'DEAD', 'UNSURE 0 RESTART', { maybeSent: true });
        out.dead += 1;
        continue;
      }
      const why = stale(db, m);
      if (why) {
        close(m, 'CANCELLED', why);
        out.cancelled += 1;
        continue;
      }
      if (Date.parse(m.nextAt) > now || (m.leaseUntil && Date.parse(m.leaseUntil) > now)) continue;
      if (due.length < 20) due.push(m.id);
    }
    const before = allOutbox(db).length;
    db.telegramOutbox = allOutbox(db).filter((m) => m.channel !== NAME || m.status === 'PENDING' || now - Date.parse(m.updatedAt || m.createdAt) < KEEP_DONE_MS);
    if (db.telegramOutbox.length !== before) dirty = true;
    if (dirty) saveDb(db);

    for (const id of due) {
      // switched off or keys changed while this round was running: nothing more goes out
      if (!canSend()) break;
      db = loadDb();
      let m = rows(db).find((x) => x.id === id);
      if (!m || m.status !== 'PENDING') continue;
      if (ttlLeft(m) < MIN_TTL_S) {
        Object.assign(m, { status: 'DEAD', lastError: 'EXPIRED', leaseUntil: null, updatedAt: nowIso() });
        out.dead += 1;
        saveDb(db);
        continue;
      }
      const why = stale(db, m);
      if (why) {
        Object.assign(m, { status: 'CANCELLED', lastError: why, leaseUntil: null, updatedAt: nowIso() });
        out.cancelled += 1;
        saveDb(db);
        continue;
      }
      const sub = allSubs(db).find((s) => s.id === m.subId);
      const sentTo = sub.endpointHash;
      const sentSv = Number(sub.sv) || 0;
      const payload = payloadFor(db, m);
      m.attempts += 1;
      m.leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
      m.sendingAt = nowIso();
      m.updatedAt = nowIso();
      saveDb(db);
      const r = await deliver(sub, m, payload);
      db = loadDb();
      m = rows(db).find((x) => x.id === id);
      if (m) m.sendingAt = null;
      if (!m || m.status !== 'PENDING') {
        saveDb(db);
        continue;
      }
      // what the push service said about the device counts only for the device still registered under it
      const subNow = allSubs(db).find((s) => s.id === m.subId && s.endpointHash === sentTo && (Number(s.sv) || 0) === sentSv);
      const fin = (status, err, extra) => Object.assign(m, { status, lastError: err ? String(err).slice(0, 160) : null, leaseUntil: null, updatedAt: nowIso() }, extra || {});
      if (r.kind === 'sent') {
        fin('SENT', null, { sentAt: nowIso(), httpStatus: r.status });
        if (subNow) Object.assign(subNow, { lastOkAt: nowIso(), lastError: null });
        out.sent += 1;
      } else if (r.kind === 'gone' || r.kind === 'blocked') {
        fin(r.kind === 'gone' ? 'CANCELLED' : 'DEAD', r.err);
        if (r.kind === 'gone') out.cancelled += 1;
        else out.dead += 1;
        if (subNow && removeSubs(db, (s) => s.id === subNow.id)) {
          audit(db, { actor: 'system', action: 'WEBPUSH_DEVICE_REMOVED', shopId: m.shopId, detail: `device ${subNow.id}: ${r.kind === 'gone' ? 'push service says it no longer exists' : 'address refused'}` });
        }
      } else if (r.kind === 'unsure') {
        fin('DEAD', `UNSURE ${r.err}`, { maybeSent: true });
        out.dead += 1;
      } else if (r.kind === 'dead' || m.attempts >= MAX_ATTEMPTS) {
        fin('DEAD', r.err);
        if (subNow) subNow.lastError = String(r.err).slice(0, 60);
        out.dead += 1;
      } else {
        const wait = r.waitMs || require('./notify').backoffMs(m.attempts);
        Object.assign(m, { nextAt: new Date(Date.now() + wait).toISOString(), leaseUntil: null, lastError: r.err, updatedAt: nowIso() });
        out.retried += 1;
      }
      saveDb(db);
    }
  } catch (err) {
    console.error('[webpush] outbox round failed:', String(err && err.message).slice(0, 200));
  } finally {
    running = false;
  }
  return out;
}

// ---- shop, Admin ----
const deviceView = (db, s) => ({ id: s.id, label: s.label, createdAt: s.createdAt, lastOkAt: s.lastOkAt || null, active: subLive(db, s) });
function statusFor(db, shopId) {
  const shop = shopOf(db, shopId) || {};
  return {
    available: canSend(),
    allowed: shopAllowed(shopId),
    publicKey: canSend() ? keys().pub : null,
    showDetails: shop.pushDetails === true,
    max: MAX_DEVICES,
    devices: subsOf(db, shopId).map((s) => deviceView(db, s))
  };
}

// the shop changed its password, was suspended or rejected, or Admin removed its devices
function revokeShop(db, shopId) {
  return removeSubs(db, (s) => s.shopId === shopId);
}

function adminSummary(db) {
  const mine = rows(db);
  const pending = mine.filter((m) => m.status === 'PENDING');
  const deadRows = mine.filter((m) => m.status === 'DEAD' && Date.now() - Date.parse(m.updatedAt || m.createdAt) < MAX_AGE_MS);
  const name = (id) => (shopOf(db, id) || {}).shopName || id;
  const byShop = new Map();
  for (const s of allSubs(db)) {
    const e = byShop.get(s.shopId) || { shopId: s.shopId, shopName: name(s.shopId), devices: 0, active: 0 };
    e.devices += 1;
    if (subLive(db, s)) e.active += 1;
    byShop.set(s.shopId, e);
  }
  return {
    configured: configured(),
    keyProblem: keysPresent() && !configured(),
    enabled: enabled(),
    sending: canSend(),
    pilotShops: pilotShops().includes('*') ? '*' : pilotShops().length,
    devices: allSubs(db).length,
    shops: [...byShop.values()],
    sent: mine.filter((m) => m.status === 'SENT').length,
    pending: pending.length,
    oldestPendingAt: pending.map((m) => m.createdAt).sort()[0] || null,
    dead: deadRows.length,
    failures: deadRows.slice(-20).reverse().map((m) => ({ shopId: m.shopId, shopName: name(m.shopId), event: m.event, orderCode: m.orderCode, attempts: m.attempts, error: m.lastError, maybeSent: !!m.maybeSent, at: m.updatedAt }))
  };
}

function registerRoutes(app, deps) {
  audit = deps.recordAuditLog;
  const subLimiter = deps.createRateLimiter(Number(env('SUBSCRIBE_LIMIT')) || 30, 15 * 60 * 1000);
  const testLimiter = deps.createRateLimiter(Number(env('TEST_LIMIT')) || 10, 15 * 60 * 1000);
  const gate = (req, res, db) => {
    if (!canSend()) return res.status(503).json({ error: 'Thông báo trên trình duyệt chưa được bật trên máy chủ.', code: 'WEBPUSH_OFF' }), null;
    const shop = shopOf(db, req.shop.id);
    if (!shopOk(shop)) return res.status(403).json({ error: 'Cửa hàng cần được Admin duyệt trước khi bật thông báo.', code: 'SHOP_NOT_APPROVED' }), null;
    if (!shopAllowed(shop.id)) return res.status(403).json({ error: 'Cửa hàng chưa nằm trong danh sách chạy thử thông báo trên trình duyệt.', code: 'WEBPUSH_NOT_IN_PILOT' }), null;
    return shop;
  };

  app.get('/api/shops/me/webpush', deps.requireMemberShop, (req, res) => res.json(statusFor(loadDb(), req.shop.id)));

  app.post('/api/shops/me/webpush', deps.requireMemberShop, subLimiter, (req, res) => {
    const db = loadDb();
    const shop = gate(req, res, db);
    if (!shop) return;
    const b = req.body || {};
    const s = b.subscription;
    if (!subscriptionOk(s)) return res.status(400).json({ error: 'Đăng ký thông báo không hợp lệ. Hãy mở bằng Chrome, Safari, Firefox hoặc Edge rồi thử lại.', code: 'WEBPUSH_BAD_SUBSCRIPTION' });
    const hash = sha(`ep:${s.endpoint}`);
    const label = (typeof b.label === 'string' ? b.label : '').replace(/[\u0000-\u001f\u007f<>"'`]/g, '').trim().slice(0, 60) || 'Máy chưa đặt tên';
    // every check first, then the changes: a refused registration changes nothing
    const others = allSubs(db).filter((x) => x.endpointHash === hash && x.shopId !== shop.id);
    let sub = allSubs(db).find((x) => x.endpointHash === hash && x.shopId === shop.id);
    // registrations made before a new server key or password can never be used again: they do not take a place
    const unusable = subsOf(db, shop.id).filter((x) => x !== sub && (x.vapidFp !== vapidFp() || Number(x.tv) !== tvOf(shop)));
    if (!sub && subsOf(db, shop.id).length - unusable.length >= MAX_DEVICES) {
      return res.status(409).json({ error: `Mỗi cửa hàng nhận thông báo trên tối đa ${MAX_DEVICES} máy. Hãy gỡ bớt một máy trong danh sách.`, code: 'WEBPUSH_MAX_DEVICES' });
    }
    if (unusable.length) {
      removeSubs(db, (x) => unusable.includes(x));
      audit(db, { actor: 'system', action: 'WEBPUSH_DEVICE_EXPIRED', shopId: shop.id, detail: `${unusable.length} device(s) registered with an old server key or password` });
    }
    // the browser belonged to another shop (shared phone): it stops getting that shop's orders
    for (const o of others) {
      removeSubs(db, (x) => x.id === o.id);
      audit(db, { actor: 'system', action: 'WEBPUSH_DEVICE_MOVED', shopId: o.shopId, detail: `device ${o.id} registered by another shop` });
    }
    const fresh = { shopId: shop.id, tv: tvOf(shop), vapidFp: vapidFp(), endpointHash: hash, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, label, updatedAt: nowIso() };
    if (sub) {
      const renewed = sub.p256dh !== fresh.p256dh || sub.auth !== fresh.auth || Number(sub.tv) !== fresh.tv || sub.vapidFp !== fresh.vapidFp;
      Object.assign(sub, fresh, renewed ? { sv: (Number(sub.sv) || 0) + 1 } : {});
    } else {
      sub = { id: `wps_${crypto.randomBytes(8).toString('hex')}`, ...fresh, sv: 0, createdAt: nowIso(), lastOkAt: null, lastError: null };
      allSubs(db).push(sub);
    }
    audit(db, { actor: 'shop', action: 'WEBPUSH_SUBSCRIBED', shopId: shop.id, detail: `device ${sub.id} (${label})` });
    saveDb(db);
    res.json({ ...statusFor(db, shop.id), deviceId: sub.id });
  });

  // by device id (the shop's list) or by the browser's own endpoint (turning it off on this browser, logging out)
  app.post('/api/shops/me/webpush/remove', deps.requireMemberShop, (req, res) => {
    const db = loadDb();
    const b = req.body || {};
    const hash = typeof b.endpoint === 'string' && b.endpoint.length <= MAX_ENDPOINT ? sha(`ep:${b.endpoint}`) : null;
    const id = typeof b.id === 'string' ? b.id : null;
    if (!hash && !id) return res.status(400).json({ error: 'Thiếu máy cần gỡ.', code: 'WEBPUSH_BAD_DEVICE' });
    const gone = allSubs(db).filter((s) => s.shopId === req.shop.id && ((id && s.id === id) || (hash && s.endpointHash === hash)));
    if (gone.length) {
      removeSubs(db, (s) => gone.includes(s));
      audit(db, { actor: 'shop', action: 'WEBPUSH_UNSUBSCRIBED', shopId: req.shop.id, detail: gone.map((s) => `device ${s.id}`).join(', ') });
      saveDb(db);
    }
    res.json({ ...statusFor(db, req.shop.id), removed: gone.length });
  });

  app.put('/api/shops/me/webpush/settings', deps.requireMemberShop, (req, res) => {
    const v = req.body && req.body.showDetails;
    if (typeof v !== 'boolean') return res.status(400).json({ error: 'Lựa chọn không hợp lệ.', code: 'WEBPUSH_BAD_SETTING' });
    const db = loadDb();
    const shop = shopOf(db, req.shop.id);
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy cửa hàng.' });
    shop.pushDetails = v;
    audit(db, { actor: 'shop', action: 'WEBPUSH_DETAILS', shopId: shop.id, detail: v ? 'order code and total on the lock screen' : 'new order only' });
    saveDb(db);
    res.json(statusFor(db, shop.id));
  });

  app.post('/api/shops/me/webpush/test', deps.requireMemberShop, testLimiter, (req, res) => {
    const db = loadDb();
    const shop = gate(req, res, db);
    if (!shop) return;
    // one chosen device at a time
    const id = req.body && typeof req.body.id === 'string' ? req.body.id : null;
    if (!id) return res.status(400).json({ error: 'Chọn máy cần gửi thử.', code: 'WEBPUSH_BAD_DEVICE' });
    const queued = enqueueTest(db, shop.id, id);
    if (!queued.length) return res.status(409).json({ error: 'Máy này chưa nhận thông báo.', code: 'WEBPUSH_NO_DEVICE' });
    audit(db, { actor: 'shop', action: 'WEBPUSH_TEST', shopId: shop.id, detail: `device ${id}` });
    saveDb(db);
    res.json({ ok: true, queued: queued.length });
  });

  app.get('/api/admin/webpush', deps.requireAdmin, (req, res) => res.json(adminSummary(loadDb())));
  app.post('/api/admin/webpush/shops/:shopId/revoke', deps.requireAdmin, (req, res) => {
    const db = loadDb();
    const n = revokeShop(db, String(req.params.shopId));
    if (n) audit(db, { actor: 'admin', action: 'WEBPUSH_REVOKED', shopId: String(req.params.shopId), detail: `${n} device(s) removed by Admin` });
    saveDb(db);
    res.json({ removed: n, summary: adminSummary(db) });
  });
}

let timer = null;
function startWorker() {
  if (timer || !configured() || !enabled() || isDevMode()) return false;
  timer = setInterval(processOutbox, 3000);
  timer.unref();
  console.log('[webpush] order alerts on');
  return true;
}

function setTransport(fn) {
  if (process.env.NODE_ENV !== 'test') throw new Error('setTransport is for tests only');
  transport = fn;
}

module.exports = { enqueueForNotification, processOutbox, revokeShop, registerRoutes, startWorker, setTransport, adminSummary, statusFor, endpointOk, subscriptionOk, isPublicIp, safeLookup, hostAllowed, vapidFp, MAX_DEVICES };
