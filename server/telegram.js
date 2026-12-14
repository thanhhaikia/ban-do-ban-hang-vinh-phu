'use strict';

/**
 * V4.8.2: new-order alerts for shop owners over Telegram.
 *
 * - A shop links its private Telegram chat with a one-time code (10 minutes, only its HMAC is stored).
 * - An alert is written to the outbox in the same database save as the order, once per event (dedupeKey).
 * - A background worker sends the outbox; placing an order never waits for Telegram and never fails because of it.
 * - Delivery is at-least-once: a crash between "sent" and "saved" can repeat one message.
 * - The message carries the order code, total and payment method only: no customer name, phone or address,
 *   no tracking token.
 */
const crypto = require('crypto');
const { loadDb, saveDb } = require('./store');
const { isDevMode } = require('./config');
const { getAuthSecret } = require('./store');

const API = 'https://api.telegram.org';
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const MAX_AGE_MS = 24 * 3600 * 1000;
const KEEP_DONE_MS = 14 * 24 * 3600 * 1000;
const LEASE_MS = 60 * 1000;
const HTTP_TIMEOUT_MS = 8000;
const SEEN_KEEP_MS = 8 * 24 * 3600 * 1000;
const SEEN_MAX = 1000;
const EVENTS = { ORDER_CREATED: 'ORDER_NEW', ERRAND_NEW: 'ERRAND_NEW' };
const PAY_LABEL = { CASH_COD: 'Tiền mặt khi nhận hàng', TRANSFER_ON_DELIVERY: 'Chuyển khoản khi nhận hàng', VIETQR_NOW: 'VietQR trả trước' };

const botToken = () => String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const configured = () => /^\d+:[\w-]{20,}$/.test(botToken());
// tests and development never talk to the real Telegram unless a transport is injected
let transport = null;
// TELEGRAM_ENABLED=0 switches the whole feature off without removing the token
const enabled = () => !/^(0|false|off|no)$/i.test(String(process.env.TELEGRAM_ENABLED || '').trim());
const available = () => enabled() && (configured() || !!transport);
const canSend = () => enabled() && (!!transport || (configured() && !isDevMode()));
// optional pilot list: when set, only these shop ids may link
const pilotShops = () => String(process.env.TELEGRAM_PILOT_SHOPS || '').split(',').map((x) => x.trim()).filter(Boolean);
const shopAllowed = (shopId) => !pilotShops().length || pilotShops().includes(shopId);
const nowIso = () => new Date().toISOString();
const hmac = (v) => crypto.createHmac('sha256', `tg-link:${getAuthSecret()}`).update(String(v)).digest('hex');
const vnd = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const shopOk = (s) => !!s && s.active !== false && !['suspended', 'rejected'].includes(s.verificationStatus);

function links(db) {
  db.telegramLinks = Array.isArray(db.telegramLinks) ? db.telegramLinks : [];
  return db.telegramLinks;
}
function outbox(db) {
  db.telegramOutbox = Array.isArray(db.telegramOutbox) ? db.telegramOutbox : [];
  return db.telegramOutbox;
}
const linkOf = (db, shopId) => links(db).find((l) => l.shopId === shopId);

async function httpCall(method, payload) {
  if (transport) return transport(method, payload);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), HTTP_TIMEOUT_MS + (payload && payload.timeout ? payload.timeout * 1000 : 0));
  try {
    const r = await fetch(`${API}/bot${botToken()}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: ctl.signal
    });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  } finally {
    clearTimeout(timer);
  }
}

// ---- bot identity ----
// The username shown to shops comes from Telegram (getMe), never from configuration alone: a wrong
// TELEGRAM_BOT_USERNAME would send shops, and their one-time codes, to somebody else's bot.
let bot = { username: null, checkedAt: 0, error: null };
const envUsername = () => String(process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();
async function ensureBot(force) {
  if (!canSend()) return false;
  if (!force && bot.username && !bot.error) return true;
  if (!force && Date.now() - bot.checkedAt < 60 * 1000) return false;
  bot.checkedAt = Date.now();
  let res;
  try {
    res = await httpCall('getMe', {});
  } catch (err) {
    res = { status: 0, data: { description: err && err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' } };
  }
  const name = res.status === 200 && res.data && res.data.ok && res.data.result && String(res.data.result.username || '');
  if (!name) {
    bot = { username: null, checkedAt: bot.checkedAt, error: `getMe ${res.status} ${String((res.data && res.data.description) || '').slice(0, 80)}`.trim() };
    return false;
  }
  if (envUsername() && envUsername().toLowerCase() !== name.toLowerCase()) {
    bot = { username: null, checkedAt: bot.checkedAt, error: 'TELEGRAM_BOT_USERNAME khác với bot của TELEGRAM_BOT_TOKEN' };
    return false;
  }
  bot = { username: name, checkedAt: bot.checkedAt, error: null };
  return true;
}

// Tells Telegram how this server takes updates, so the two sides cannot disagree silently.
let hookState = { ok: false, error: null };
async function setupUpdates() {
  const secret = webhookSecret();
  const base = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  try {
    let res;
    if (secret) {
      if (!/^https:\/\//.test(base)) {
        hookState = { ok: false, error: 'webhook cần PUBLIC_BASE_URL dạng https://' };
        return false;
      }
      res = await httpCall('setWebhook', { url: `${base}/api/telegram/webhook`, secret_token: secret, allowed_updates: ['message'] });
    } else {
      res = await httpCall('deleteWebhook', {});
    }
    const ok = res.status === 200 && res.data && res.data.ok;
    hookState = { ok: !!ok, error: ok ? null : `${secret ? 'setWebhook' : 'deleteWebhook'} ${res.status} ${String((res.data && res.data.description) || '').slice(0, 80)}`.trim() };
    return !!ok;
  } catch (_) {
    hookState = { ok: false, error: `${secret ? 'setWebhook' : 'deleteWebhook'} NETWORK` };
    return false;
  }
}

let audit = () => {};

// ---- linking ----
function createLinkCode(db, shopId) {
  const code = crypto.randomBytes(5).toString('hex').toUpperCase();
  let link = linkOf(db, shopId);
  if (!link) {
    link = { id: shopId, shopId, chatId: null, linkedAt: null, createdAt: nowIso() };
    links(db).push(link);
  }
  link.codeHash = hmac(code);
  link.version = (Number(link.version) || 0) + 1;
  link.codeExpiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  link.updatedAt = nowIso();
  return { code, expiresAt: link.codeExpiresAt };
}

function unlink(db, shopId, reason) {
  const link = linkOf(db, shopId);
  if (!link) return false;
  const had = !!link.chatId;
  Object.assign(link, { chatId: null, linkedAt: null, codeHash: null, codeExpiresAt: null, unlinkedReason: reason || 'SHOP', version: (Number(link.version) || 0) + 1, updatedAt: nowIso() });
  for (const m of outbox(db)) if (m.shopId === shopId && m.status === 'PENDING') Object.assign(m, { status: 'CANCELLED', lastError: 'UNLINKED', updatedAt: nowIso() });
  return had;
}

// what the shop may see about its own link: never the chat id
function statusFor(db, shopId) {
  const link = linkOf(db, shopId);
  const mine = outbox(db).filter((m) => m.shopId === shopId);
  return {
    available: available() && shopAllowed(shopId),
    botUsername: bot.username || null,
    linked: !!(link && link.chatId),
    linkedAt: (link && link.linkedAt) || null,
    unlinkedReason: link && !link.chatId ? link.unlinkedReason || null : null,
    codePending: !!(link && link.codeHash && Date.parse(link.codeExpiresAt) > Date.now()),
    pending: mine.filter((m) => m.status === 'PENDING').length,
    failed: mine.filter((m) => m.status === 'DEAD').length
  };
}

// wrong codes per chat: 5 per 10 minutes
const wrongCodes = new Map();
function tooManyWrong(chatId) {
  const now = Date.now();
  const e = wrongCodes.get(chatId);
  if (wrongCodes.size > 2000) for (const [k, v] of wrongCodes) if (now > v.resetAt) wrongCodes.delete(k);
  return !!e && now <= e.resetAt && e.count >= 5;
}
function noteWrong(chatId) {
  const now = Date.now();
  const e = wrongCodes.get(chatId);
  if (!e || now > e.resetAt) wrongCodes.set(chatId, { count: 1, resetAt: now + CODE_TTL_MS });
  else e.count += 1;
}

// One Telegram update (webhook or polling). Returns the reply to send, if any. Never throws.
function handleUpdate(db, update) {
  const id = Number(update && update.update_id);
  db.meta = db.meta || {};
  if (!Number.isSafeInteger(id)) return null;
  // Updates can arrive out of order, and Telegram restarts its numbering after a week without updates,
  // so "already handled" is a list of recent ids, not "lower than the highest seen".
  const now = Date.now();
  const seen = (Array.isArray(db.meta.telegramSeenUpdates) ? db.meta.telegramSeenUpdates : []).filter((x) => now - x.at < SEEN_KEEP_MS).slice(-SEEN_MAX);
  if (seen.some((x) => x.id === id)) return null;
  seen.push({ id, at: now });
  db.meta.telegramSeenUpdates = seen;
  db.meta.telegramLastUpdateId = id;
  db.meta.telegramLastUpdateAt = nowIso();
  const msg = update.message;
  if (!msg || !msg.chat || typeof msg.text !== 'string') return null;
  const chatId = msg.chat.id;
  if (!Number.isSafeInteger(chatId)) return null;
  // groups and channels are refused: an order alert must reach one person
  if (msg.chat.type !== 'private') return null;
  const reply = (text) => ({ chatId, text });
  const text = msg.text.trim().slice(0, 100);
  if (/^\/stop\b/i.test(text)) {
    let n = 0;
    for (const l of links(db)) {
      if (l.chatId === chatId && unlink(db, l.shopId, 'STOP')) {
        n += 1;
        audit(db, { actor: 'shop', action: 'TELEGRAM_UNLINKED', shopId: l.shopId, detail: '/stop in Telegram' });
      }
    }
    return reply(n ? 'Đã hủy liên kết. Bạn sẽ không nhận thông báo đơn mới ở đây nữa.' : 'Chat này chưa liên kết với cửa hàng nào.');
  }
  const m = text.match(/^(?:\/start(?:@\w+)?\s+)?([0-9A-Fa-f]{10})$/);
  if (!m) return reply('Mở Kênh Chủ Shop > Hồ sơ > Thông báo Telegram, bấm "Lấy mã liên kết" rồi gửi mã đó vào đây.');
  if (tooManyWrong(chatId)) return reply('Bạn nhập sai mã quá nhiều lần. Vui lòng thử lại sau 10 phút.');
  const hash = hmac(m[1].toUpperCase());
  const link = links(db).find((l) => l.codeHash && l.codeHash.length === hash.length && crypto.timingSafeEqual(Buffer.from(l.codeHash), Buffer.from(hash)));
  const shop = link && (db.shops || []).find((s) => s.id === link.shopId);
  if (!link || !(Date.parse(link.codeExpiresAt) > Date.now()) || !shopOk(shop) || !shopAllowed(link.shopId)) {
    noteWrong(chatId);
    return reply('Mã không đúng hoặc đã hết hạn. Vui lòng lấy mã mới trong Kênh Chủ Shop.');
  }
  Object.assign(link, { chatId, linkedAt: nowIso(), codeHash: null, codeExpiresAt: null, unlinkedReason: null, version: (Number(link.version) || 0) + 1, updatedAt: nowIso() });
  audit(db, { actor: 'shop', action: 'TELEGRAM_LINKED', shopId: link.shopId, detail: 'one-time code used' });
  return reply(`Đã liên kết với cửa hàng "${String(shop.shopName || '').slice(0, 80)}". Bạn sẽ nhận thông báo khi có đơn mới. Gửi /stop để hủy.`);
}

// ---- outbox ----
function buildText(db, event, rec, shopId) {
  const shop = (db.shops || []).find((x) => x.id === shopId);
  const at = shop && shop.shopName ? `\nCửa hàng: ${String(shop.shopName).slice(0, 80)}` : '';
  const base = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const open = /^https:\/\//.test(base) ? `\nMở Kênh Chủ Shop để xử lý: ${base}/` : '\nMở Kênh Chủ Shop để xử lý.';
  if (event === 'TEST') return `Siri Nono: tin nhắn thử. Thông báo đơn mới qua Telegram đang hoạt động.${at}`;
  if (event === 'ERRAND_NEW') return `Siri Nono: Yêu cầu Đi chợ hộ mới #${rec.code}${at}${rec.budget ? `\nNgân sách: ${vnd(rec.budget)}` : ''}${open}`;
  return `Siri Nono: Đơn hàng mới #${rec.orderCode}${at}\nTổng tiền: ${vnd(rec.totalAmount)}\nThanh toán: ${PAY_LABEL[rec.paymentMethod] || 'Khác'}${open}`;
}

function push(db, shopId, event, code, text) {
  // nothing is queued while nothing can be sent (no token, switched off, development):
  // otherwise a pile of old alerts would go out the moment sending is turned on
  if (!canSend()) return null;
  const link = linkOf(db, shopId);
  if (!link || !link.chatId) return null;
  if (!shopOk((db.shops || []).find((s) => s.id === shopId))) return null;
  const dedupeKey = event === 'TEST' ? `TEST:${shopId}:${Date.now()}` : `${event}:${shopId}:${code}`;
  const box = outbox(db);
  const dup = box.find((m) => m.dedupeKey === dedupeKey);
  if (dup) return dup;
  const row = { id: `tg_${crypto.randomBytes(8).toString('hex')}`, dedupeKey, shopId, event, orderCode: code || '', text, status: 'PENDING', attempts: 0, nextAt: nowIso(), leaseUntil: null, lastError: null, messageId: null, createdAt: nowIso(), updatedAt: nowIso() };
  box.push(row);
  return row;
}

// called from createNotification, before the order is saved: the alert is stored together with the order
function enqueueForNotification(db, notif) {
  try {
    const event = notif && notif.recipientType === 'SHOP' && EVENTS[notif.type];
    if (!event) return null;
    const rec = event === 'ORDER_NEW' ? (db.orders || []).find((o) => o.id === notif.orderId) : (db.errands || []).find((e) => e.id === notif.orderId);
    if (!rec) return null;
    return push(db, notif.recipientId, event, rec.orderCode || rec.code, buildText(db, event, rec, notif.recipientId));
  } catch (_) {
    return null; // an alert must never break an order
  }
}

const enqueueTest = (db, shopId) => push(db, shopId, 'TEST', '', buildText(db, 'TEST', null, shopId));

function backoffMs(attempts) {
  // waits after attempt 1..7: 10s, 30s, 2m, 10m, 30m, 1h, 3h (about 5 hours in all, inside the 24-hour limit)
  const steps = [10, 30, 120, 600, 1800, 3600, 10800];
  const base = steps[Math.min(steps.length, Math.max(1, attempts)) - 1] * 1000;
  return base + Math.floor(Math.random() * base * 0.1);
}

let running = false;
// Sends what is due. Returns { sent, retried, dead, cancelled }.
async function processOutbox() {
  const out = { sent: 0, retried: 0, dead: 0, cancelled: 0 };
  if (running || !canSend()) return out;
  running = true;
  try {
    const now = Date.now();
    let db = loadDb();
    // Telegram said "too many requests": the limit is for the whole bot, so nothing is sent until it passes
    if (Date.parse((db.meta && db.meta.telegramCooldownUntil) || '') > now) return out;
    let dirty = false;
    const close = (m, status, err) => {
      Object.assign(m, { status, lastError: err || null, leaseUntil: null, updatedAt: nowIso() });
      dirty = true;
    };
    const due = [];
    for (const m of outbox(db)) {
      if (m.status !== 'PENDING') continue;
      if (now - Date.parse(m.createdAt) > MAX_AGE_MS) {
        close(m, 'DEAD', 'EXPIRED');
        out.dead += 1;
        continue;
      }
      const link = linkOf(db, m.shopId);
      if (!link || !link.chatId || !shopOk(db.shops.find((s) => s.id === m.shopId))) {
        close(m, 'CANCELLED', 'SHOP_OR_LINK_INACTIVE');
        out.cancelled += 1;
        continue;
      }
      if (Date.parse(m.nextAt) > now || (m.leaseUntil && Date.parse(m.leaseUntil) > now)) continue;
      if (due.length < 20) due.push(m.id);
    }
    const before = db.telegramOutbox.length;
    db.telegramOutbox = db.telegramOutbox.filter((m) => m.status === 'PENDING' || now - Date.parse(m.updatedAt || m.createdAt) < KEEP_DONE_MS);
    if (db.telegramOutbox.length !== before) dirty = true;
    if (dirty) saveDb(db);

    for (const id of due) {
      db = loadDb();
      let m = outbox(db).find((x) => x.id === id);
      const link = m && linkOf(db, m.shopId);
      if (!m || m.status !== 'PENDING') continue;
      // checked again right before each send: the shop may have been suspended or unlinked a moment ago
      if (!link || !link.chatId || !shopOk((db.shops || []).find((s) => s.id === m.shopId))) {
        Object.assign(m, { status: 'CANCELLED', lastError: 'SHOP_OR_LINK_INACTIVE', leaseUntil: null, updatedAt: nowIso() });
        out.cancelled += 1;
        saveDb(db);
        continue;
      }
      const sentTo = { chatId: link.chatId, version: Number(link.version) || 0 };
      m.attempts += 1;
      m.leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
      m.updatedAt = nowIso();
      saveDb(db);
      let res;
      try {
        res = await httpCall('sendMessage', { chat_id: link.chatId, text: m.text, disable_web_page_preview: true });
      } catch (err) {
        res = { status: 0, data: { description: err && err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' } };
      }
      db = loadDb();
      m = outbox(db).find((x) => x.id === id);
      if (!m || m.status !== 'PENDING') continue;
      const linkNow = linkOf(db, m.shopId);
      const sameLink = !!linkNow && linkNow.chatId === sentTo.chatId && (Number(linkNow.version) || 0) === sentTo.version;
      const d = res.data || {};
      const desc = String(d.description || '').slice(0, 120);
      if (res.status === 200 && d.ok) {
        Object.assign(m, { status: 'SENT', messageId: (d.result && d.result.message_id) || null, sentAt: nowIso(), leaseUntil: null, lastError: null, updatedAt: nowIso() });
        out.sent += 1;
      } else if (res.status === 429) {
        const wait = Math.min(3600, Math.max(1, Number(d.parameters && d.parameters.retry_after) || 30));
        // rate limited: wait as told; this is not the message's fault, so it does not use up an attempt
        Object.assign(m, { attempts: m.attempts - 1, nextAt: new Date(Date.now() + wait * 1000).toISOString(), leaseUntil: null, lastError: '429', updatedAt: nowIso() });
        db.meta.telegram429 = (Number(db.meta.telegram429) || 0) + 1;
        db.meta.telegramCooldownUntil = new Date(Date.now() + wait * 1000).toISOString();
        out.retried += 1;
        saveDb(db);
        break; // the limit is per bot: stop this round
      } else if (res.status === 403 || res.status === 400 || res.status === 401 || res.status === 404) {
        Object.assign(m, { status: 'DEAD', leaseUntil: null, lastError: `${res.status} ${desc}`, updatedAt: nowIso() });
        out.dead += 1;
        // the owner blocked the bot or the chat is gone: stop sending to it
        // only when the answer is about the chat that is still linked: a re-linked shop keeps its new chat
        if ((res.status === 403 || /chat not found/i.test(desc)) && sameLink && unlink(db, m.shopId, 'BLOCKED')) {
          audit(db, { actor: 'system', action: 'TELEGRAM_UNLINKED', shopId: m.shopId, detail: 'bot blocked or chat gone' });
        }
      } else if (m.attempts >= MAX_ATTEMPTS) {
        Object.assign(m, { status: 'DEAD', leaseUntil: null, lastError: `${res.status} ${desc}`, updatedAt: nowIso() });
        out.dead += 1;
      } else {
        Object.assign(m, { nextAt: new Date(Date.now() + backoffMs(m.attempts)).toISOString(), leaseUntil: null, lastError: `${res.status} ${desc}`, updatedAt: nowIso() });
        out.retried += 1;
      }
      saveDb(db);
    }
  } catch (err) {
    console.error('[telegram] outbox round failed:', String(err && err.message).slice(0, 200));
  } finally {
    running = false;
  }
  return out;
}

async function sendReply(r) {
  if (!r || !canSend()) return;
  try {
    await httpCall('sendMessage', { chat_id: r.chatId, text: r.text });
  } catch (_) {
    /* a lost reply only means the owner asks again */
  }
}

function applyUpdates(updates) {
  const db = loadDb();
  const replies = [];
  const before = JSON.stringify([db.meta && db.meta.telegramSeenUpdates, db.telegramLinks, (db.telegramOutbox || []).length]);
  for (const u of updates) {
    try {
      const r = handleUpdate(db, u);
      if (r) replies.push(r);
    } catch (_) {
      /* skip a malformed update */
    }
  }
  if (JSON.stringify([db.meta && db.meta.telegramSeenUpdates, db.telegramLinks, (db.telegramOutbox || []).length]) !== before) saveDb(db);
  return replies;
}

function notePollError(err) {
  const db = loadDb();
  db.meta = db.meta || {};
  const cur = db.meta.telegramPollError || null;
  if ((cur && cur.error) === err) return;
  db.meta.telegramPollError = err ? { error: err, since: nowIso() } : null;
  saveDb(db);
}

let polling = false;
async function pollOnce() {
  if (polling || !canSend()) return 0;
  polling = true;
  try {
    const meta = loadDb().meta || {};
    const req = { timeout: 0, allowed_updates: ['message'] };
    // after a week of silence Telegram may restart update ids, so the old offset is not trusted then
    if (Number(meta.telegramLastUpdateId) && Date.now() - Date.parse(meta.telegramLastUpdateAt || '') < 6 * 24 * 3600 * 1000) req.offset = Number(meta.telegramLastUpdateId) + 1;
    let res;
    try {
      res = await httpCall('getUpdates', req);
    } catch (err) {
      res = { status: 0, data: { description: err && err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' } };
    }
    const ok = res.status === 200 && res.data && res.data.ok !== false && Array.isArray(res.data.result);
    // e.g. 401 (token revoked) or 409 (a webhook is still registered): linking is dead until fixed, so Admin must see it
    notePollError(ok ? null : `${res.status} ${String((res.data && res.data.description) || '').slice(0, 120)}`.trim());
    const list = ok ? res.data.result : [];
    if (!list.length) return 0;
    for (const r of applyUpdates(list)) await sendReply(r);
    return list.length;
  } catch (_) {
    return 0;
  } finally {
    polling = false;
  }
}

function adminSummary(db) {
  const box = outbox(db);
  const pending = box.filter((m) => m.status === 'PENDING');
  const oldest = pending.reduce((a, m) => (!a || m.createdAt < a ? m.createdAt : a), null);
  const shops = new Map((db.shops || []).map((s) => [s.id, s.shopName]));
  return {
    configured: configured(),
    enabled: enabled(),
    pilotShops: pilotShops().length,
    sending: canSend(),
    botUsername: bot.username,
    botError: canSend() ? bot.error || (hookState.error ? hookState.error : null) : null,
    pollError: (!webhookSecret() && db.meta && db.meta.telegramPollError) || null,
    cooldownUntil: db.meta && Date.parse(db.meta.telegramCooldownUntil || '') > Date.now() ? db.meta.telegramCooldownUntil : null,
    mode: webhookSecret() ? 'webhook' : 'polling',
    linkedShops: links(db).filter((l) => l.chatId).length,
    pending: pending.length,
    oldestPendingAt: oldest,
    dead: box.filter((m) => m.status === 'DEAD').length,
    sent: box.filter((m) => m.status === 'SENT').length,
    rateLimited: Number(db.meta && db.meta.telegram429) || 0,
    failures: box
      .filter((m) => m.status === 'DEAD')
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .slice(0, 20)
      .map((m) => ({ shopId: m.shopId, shopName: shops.get(m.shopId) || '', event: m.event, orderCode: m.orderCode, attempts: m.attempts, error: m.lastError, at: m.updatedAt }))
  };
}

const webhookSecret = () => {
  const s = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  return /^[\w-]{16,256}$/.test(s) ? s : '';
};

function registerRoutes(app, { requireMemberShop, requireAdmin, createRateLimiter, recordAuditLog }) {
  audit = recordAuditLog;
  const linkLimiter = createRateLimiter(Number(process.env.TELEGRAM_LINK_LIMIT) || 10, 15 * 60 * 1000);
  const hookLimiter = createRateLimiter(600, 60 * 1000);
  const lastTest = new Map();

  app.get('/api/shops/me/telegram', requireMemberShop, (req, res) => res.json(statusFor(loadDb(), req.shop.id)));

  app.post('/api/shops/me/telegram/link-code', requireMemberShop, linkLimiter, async (req, res) => {
    if (!available() || !shopAllowed(req.shop.id)) return res.status(503).json({ error: 'Hệ thống chưa bật thông báo Telegram.', code: 'TELEGRAM_NOT_CONFIGURED' });
    // no code is handed out until Telegram has confirmed which bot this server speaks for
    if (!(await ensureBot())) return res.status(503).json({ error: 'Chưa kết nối được với bot Telegram. Vui lòng thử lại sau ít phút.', code: 'TELEGRAM_BOT_UNVERIFIED' });
    const db = loadDb();
    const r = createLinkCode(db, req.shop.id);
    recordAuditLog(db, { actor: 'shop', action: 'TELEGRAM_LINK_CODE', shopId: req.shop.id, detail: 'issued' });
    saveDb(db);
    res.status(201).json({ ...r, ...statusFor(db, req.shop.id) });
  });

  app.post('/api/shops/me/telegram/test', requireMemberShop, linkLimiter, (req, res) => {
    if (!available()) return res.status(503).json({ error: 'Hệ thống chưa bật thông báo Telegram.', code: 'TELEGRAM_NOT_CONFIGURED' });
    const db = loadDb();
    const last = lastTest.get(req.shop.id) || 0;
    if (Date.now() - last < 60 * 1000) return res.status(429).json({ error: 'Mỗi phút chỉ gửi thử được một lần.', code: 'RATE_LIMITED' });
    if (!canSend()) return res.status(503).json({ error: 'Máy chủ đang ở chế độ thử, không gửi tin Telegram thật.', code: 'TELEGRAM_NOT_SENDING' });
    const row = enqueueTest(db, req.shop.id);
    if (!row) return res.status(409).json({ error: 'Cửa hàng chưa liên kết Telegram.', code: 'TELEGRAM_NOT_LINKED' });
    lastTest.set(req.shop.id, Date.now());
    recordAuditLog(db, { actor: 'shop', action: 'TELEGRAM_TEST', shopId: req.shop.id, detail: 'queued' });
    saveDb(db);
    res.status(202).json({ queued: true });
  });

  app.delete('/api/shops/me/telegram', requireMemberShop, (req, res) => {
    const db = loadDb();
    const had = unlink(db, req.shop.id, 'SHOP');
    if (had) recordAuditLog(db, { actor: 'shop', action: 'TELEGRAM_UNLINKED', shopId: req.shop.id, detail: 'by shop' });
    saveDb(db);
    res.json(statusFor(db, req.shop.id));
  });

  app.get('/api/admin/telegram', requireAdmin, (req, res) => res.json(adminSummary(loadDb())));

  // after the cause is fixed (token, network): failed alerts younger than 24 hours go back in the queue
  app.post('/api/admin/telegram/requeue', requireAdmin, (req, res) => {
    const db = loadDb();
    let n = 0;
    for (const m of outbox(db)) {
      if (m.status !== 'DEAD' || m.event === 'TEST' || Date.now() - Date.parse(m.createdAt) > MAX_AGE_MS) continue;
      const link = linkOf(db, m.shopId);
      if (!link || !link.chatId) continue;
      Object.assign(m, { status: 'PENDING', attempts: 0, nextAt: nowIso(), leaseUntil: null, updatedAt: nowIso() });
      n += 1;
    }
    if (n) {
      recordAuditLog(db, { actor: 'admin', action: 'TELEGRAM_REQUEUE', detail: `${n} alerts` });
      saveDb(db);
    }
    res.json({ requeued: n, ...adminSummary(db) });
  });

  // Telegram calls this only when TELEGRAM_WEBHOOK_SECRET is set; the secret header is the only credential
  app.post('/api/telegram/webhook', hookLimiter, (req, res) => {
    const secret = webhookSecret();
    const given = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(secret).digest();
    if (!secret || !enabled() || !crypto.timingSafeEqual(a, b)) return res.status(404).json({ error: 'Không tìm thấy API endpoint.' });
    const replies = applyUpdates([req.body || {}]);
    res.json({ ok: true });
    replies.reduce((p, r) => p.then(() => sendReply(r)), Promise.resolve());
  });
}

let timers = [];
function startWorker() {
  if (timers.length || !configured() || !enabled() || isDevMode()) return false;
  ensureBot(true).then((ok) => {
    if (!ok) console.error('[telegram] bot check failed:', bot.error);
    return setupUpdates();
  }).then((ok) => {
    if (!ok) console.error('[telegram] update channel not ready:', hookState.error);
  });
  timers.push(setInterval(() => { if (!bot.username) ensureBot(); }, 60 * 1000));
  timers.push(setInterval(processOutbox, 3000));
  if (!webhookSecret()) timers.push(setInterval(pollOnce, 3000));
  timers.forEach((t) => t.unref());
  console.log(`[telegram] order alerts on (${webhookSecret() ? 'webhook' : 'polling'})`);
  return true;
}

function setTransport(fn) {
  if (process.env.NODE_ENV !== 'test') throw new Error('setTransport is for tests only');
  transport = fn;
  bot = { username: null, checkedAt: 0, error: null };
}

module.exports = { ensureBot, setupUpdates, backoffMs, registerRoutes, startWorker, enqueueForNotification, processOutbox, pollOnce, handleUpdate, applyUpdates, statusFor, adminSummary, setTransport, configured, buildText, MAX_ATTEMPTS };
