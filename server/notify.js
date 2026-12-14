'use strict';

/**
 * Order alerts for shop owners over a chat app, one "channel" per app (Telegram, Zalo).
 * Everything the apps have in common lives here; what differs (addresses, the shape of an incoming
 * message, what each error means) lives in the adapter that createChannel() receives.
 *
 * - A shop links its private chat with a one-time code (10 minutes, only its HMAC is stored). The code and
 *   the link belong to one channel, one shop and one password: changing the password ends both.
 * - An alert is written to the outbox in the same database save as the order, once per event (dedupeKey),
 *   and remembers which link it was written for: it is never sent to a chat linked later.
 * - A background worker sends the outbox; placing an order never waits for the app and never fails because of it.
 * - Nothing is sent or received until the app has confirmed which bot this server speaks for; a link belongs
 *   to that bot, so changing the bot ends every link.
 * - A shop linked on two apps gets each alert on one of them (its choice, or the one linked last); the
 *   other is used only when the first clearly cannot deliver. "Both" is the shop's choice.
 * - Delivery is at-least-once: a crash between "sent" and "saved" can repeat one message.
 * - The message carries the shop name, order code, total and payment method only.
 */
const crypto = require('crypto');
const { loadDb, saveDb, getAuthSecret } = require('./store');
const { isDevMode } = require('./config');

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const MAX_AGE_MS = 24 * 3600 * 1000;
const KEEP_DONE_MS = 14 * 24 * 3600 * 1000;
const LEASE_MS = 60 * 1000;
const HTTP_TIMEOUT_MS = 8000;
const SEEN_KEEP_MS = 8 * 24 * 3600 * 1000;
const SEEN_MAX = 1000;
const RECHECK_MS = 10 * 60 * 1000;
const HOOK_RECHECK_MS = 30 * 60 * 1000;
const MAX_COOLDOWN_MS = 24 * 3600 * 1000;
// what a restore makes the server forget about a bot; the month's message count is kept (it can only be too low)
const META_KEYS = ['SeenUpdates', 'LastUpdateId', 'LastUpdateAt', 'PollError', 'CooldownUntil', '429', 'Paused'];
const EVENTS = { ORDER_CREATED: 'ORDER_NEW', ERRAND_NEW: 'ERRAND_NEW' };
const PAY_LABEL = { CASH_COD: 'Tiền mặt khi nhận hàng', TRANSFER_ON_DELIVERY: 'Chuyển khoản khi nhận hàng', VIETQR_NOW: 'VietQR trả trước' };

const nowIso = () => new Date().toISOString();
const vnd = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`;
// only shops Admin has approved (older records carry no status and count as approved)
const shopOk = (s) => !!s && s.active !== false && (s.verificationStatus || 'approved') === 'approved';
const tvOf = (s) => Number(s && s.tokenVersion) || 0;

function backoffMs(attempts) {
  // waits after attempt 1..7: 10s, 30s, 2m, 10m, 30m, 1h, 3h (about 5 hours in all, inside the 24-hour limit)
  const steps = [10, 30, 120, 600, 1800, 3600, 10800];
  const base = steps[Math.min(steps.length, Math.max(1, attempts)) - 1] * 1000;
  return base + Math.floor(Math.random() * base * 0.1);
}

const channels = [];

function createChannel(a) {
  const NAME = a.name; // 'telegram'
  const ENV = a.name.toUpperCase();
  const env = (k) => String(process.env[`${ENV}_${k}`] || '').trim();
  const mk = (k) => `${NAME}${k}`; // key in db.meta
  const isMine = (r) => (r.channel || 'telegram') === NAME;

  const botToken = () => env('BOT_TOKEN');
  const configured = () => a.tokenOk(botToken());
  // tests and development never talk to the real service unless a transport is injected
  let transport = null;
  // <NAME>_ENABLED=0 switches the whole channel off without removing the token
  const enabled = () => !/^(0|false|off|no)$/i.test(env('ENABLED'));
  const available = () => enabled() && (configured() || !!transport);
  const canSend = () => enabled() && (!!transport || (configured() && !isDevMode()));
  // Pilot list: only these shops may link, be sent to, or test. Empty means nobody: opening the channel
  // to every approved shop is a decision somebody must write down as "*".
  const pilotShops = () => env('PILOT_SHOPS').split(',').map((x) => x.trim()).filter(Boolean);
  const shopAllowed = (shopId) => pilotShops().includes('*') || pilotShops().includes(shopId);
  // the code is bound to the channel and to the shop: it opens nothing anywhere else
  const hmac = (shopId, code) => crypto.createHmac('sha256', `${a.idPrefix}-link:${getAuthSecret()}`).update(`${shopId}:${code}`).digest('hex');
  const webhookSecret = () => (/^[\w-]{16,256}$/.test(env('WEBHOOK_SECRET')) ? env('WEBHOOK_SECRET') : '');
  const baseUrl = () => String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

  function allLinks(db) {
    db.telegramLinks = Array.isArray(db.telegramLinks) ? db.telegramLinks : [];
    return db.telegramLinks;
  }
  function allOutbox(db) {
    db.telegramOutbox = Array.isArray(db.telegramOutbox) ? db.telegramOutbox : [];
    return db.telegramOutbox;
  }
  const links = (db) => allLinks(db).filter(isMine);
  const outbox = (db) => allOutbox(db).filter(isMine);
  const linkOf = (db, shopId) => links(db).find((l) => l.shopId === shopId);
  const shopOf = (db, shopId) => (db.shops || []).find((s) => s.id === shopId);
  const ver = (l) => Number(l && l.version) || 0;
  // A link is good for sending only while the shop is approved, on the pilot list, has not changed its
  // password, and the server still speaks for the bot the link was made with. While the bot is not yet
  // confirmed nothing is sent anyway, so the bot is compared only once it is known.
  const linkLive = (db, link) => {
    const shop = link && shopOf(db, link.shopId);
    return !!link && !!link.chatId && shopOk(shop) && shopAllowed(link.shopId) && Number(link.tv) === tvOf(shop) && (!bot.id || link.botId === bot.id);
  };
  const coolLeft = (db) => Math.max(0, Date.parse((db.meta && db.meta[mk('CooldownUntil')]) || '') - Date.now()) || 0;
  const cooling = (db) => coolLeft(db) > 0;
  // paused: the service refused the bot for a reason that does not pass by itself (monthly quota). Admin reopens it.
  const pausedInfo = (db) => (db.meta && db.meta[mk('Paused')]) || null;
  const blocked = (db) => cooling(db) || !!pausedInfo(db);

  let audit = () => {};
  // set by the module once the channel exists: hands an alert this channel cannot deliver to another one
  let giveUp = () => null;

  async function httpCall(method, payload) {
    if (transport) return transport(method, payload);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), HTTP_TIMEOUT_MS + (payload && payload.timeout ? payload.timeout * 1000 : 0));
    try {
      const r = await fetch(a.url(botToken(), method), {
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
  async function safeCall(method, payload) {
    try {
      return (await httpCall(method, payload)) || { status: 0, data: { description: 'NO_RESPONSE' } };
    } catch (err) {
      // refused before anything was sent (no route, no such host, connection refused): safe to try again.
      // Anything else (no answer in time, connection cut) may have reached the service.
      const code = String((err && err.cause && err.cause.code) || (err && err.code) || '');
      const notSent = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].includes(code);
      return { status: 0, data: { description: err && err.name === 'AbortError' ? 'TIMEOUT' : notSent ? 'NOT_SENT' : 'NETWORK' } };
    }
  }

  // ---- bot identity ----
  // The bot name shown to shops comes from the service (getMe), never from configuration alone: a wrong
  // name would send shops, and their one-time codes, to somebody else's bot.
  const errText = (res) => (a.errText ? a.errText(res) : `${res.status} ${String((res.data && res.data.description) || '')}`.trim());
  // verifiedAt: the last time the service itself confirmed the bot (checkedAt also moves when it could not be asked)
  let bot = { id: null, username: null, checkedAt: 0, verifiedAt: 0, error: null };
  let hookState = { ok: false, error: null, checkedAt: 0, botId: null };
  // one getMe at a time: callers that arrive together share its answer
  let botP = null;
  const ensureBot = (force) => botP || (botP = checkBot(force).finally(() => { botP = null; }));
  async function checkBot(force) {
    if (!canSend()) return false;
    // asked again every 10 minutes: a token revoked while the bot is quiet must not stay "confirmed"
    const known = bot.username && !bot.error;
    if (!force && known && Date.now() - bot.checkedAt < RECHECK_MS) return true;
    if (!force && known) {
      const again = await safeCall('getMe', {});
      const who = a.botInfo(again);
      if (who && String(who.id) === bot.id) {
        Object.assign(bot, { checkedAt: Date.now(), verifiedAt: Date.now(), username: who.name });
        return true;
      }
      // only "token refused / no such bot" or another bot ends what is known; anything else (maintenance,
      // network, their server busy) keeps it and asks again in a minute
      const refused = !who && (a.authFail ? a.authFail(again) : again.status === 401 || again.status === 404);
      if (!who && !refused) {
        bot.checkedAt = Date.now() - RECHECK_MS + 60 * 1000;
        return true;
      }
      halt(who ? 'getMe: token này thuộc bot khác' : `getMe ${errText(again)}`);
      if (!who) return false;
      bot.checkedAt = 0;
    }
    if (!force && Date.now() - bot.checkedAt < 55 * 1000) return false;
    bot.checkedAt = Date.now();
    const before = bot.id;
    const res = await safeCall('getMe', {});
    const info = a.botInfo(res);
    const name = info && info.name;
    if (!name || !info.id) {
      bot = { id: null, username: null, checkedAt: bot.checkedAt, verifiedAt: 0, error: `getMe ${errText(res).slice(0, 90)}` };
      return false;
    }
    const want = env('BOT_USERNAME').replace(/^@/, '');
    if (want && want.toLowerCase() !== name.toLowerCase()) {
      bot = { id: null, username: null, checkedAt: bot.checkedAt, verifiedAt: 0, error: `${ENV}_BOT_USERNAME khác với bot của ${ENV}_BOT_TOKEN` };
      return false;
    }
    bot = { id: String(info.id), username: name, checkedAt: bot.checkedAt, verifiedAt: Date.now(), error: null };
    // another bot now: what the old one had queued goes to the shop's other app (see stale())
    if (before && before !== bot.id) hookState = { ok: false, error: null, checkedAt: 0, botId: null };
    return true;
  }

  // Tells the service how this server takes updates, so the two sides cannot disagree silently.
  // Only ever called for a bot that getMe has confirmed.
  async function setupUpdates(force) {
    if (!bot.username) return false;
    if (!force && hookState.ok && hookState.botId === bot.id) {
      // a registered webhook is asked about every 30 minutes (getWebhookInfo): changed or removed from outside,
      // it is registered again at once; no clear answer keeps it and asks again in a minute
      if (!webhookSecret() || Date.now() - hookState.checkedAt < HOOK_RECHECK_MS) return true;
      const info = await safeCall('getWebhookInfo', {});
      // an answer without a url field is not taken as "removed" (field names to be confirmed with the real bot)
      const url = info.status === 200 && info.data && info.data.ok === true && info.data.result && typeof info.data.result.url === 'string' ? info.data.result.url : null;
      if (url === null || url === `${baseUrl()}${a.hookPath}`) {
        hookState.checkedAt = url === null ? Date.now() - HOOK_RECHECK_MS + 60 * 1000 : Date.now();
        return true;
      }
      hookState = { ok: false, error: `webhook đã bị đổi hoặc xóa bên ngoài (${url.slice(0, 80) || 'trống'}), đang đăng ký lại`, checkedAt: 0, botId: null };
      hookChanged += 1;
    }
    if (!force && Date.now() - hookState.checkedAt < 55 * 1000) return false;
    const secret = webhookSecret();
    const at = Date.now();
    if (env('WEBHOOK_SECRET') && !secret) {
      hookState = { ok: false, checkedAt: at, error: `${ENV}_WEBHOOK_SECRET phải dài 16–256 ký tự (chữ, số, _ hoặc -)` };
      return false;
    }
    // a service that expects a webhook in production gets polling only when somebody asked for it by name
    if (!secret && a.hookRequired && process.env.NODE_ENV === 'production' && env('ALLOW_POLLING') !== '1') {
      hookState = { ok: false, checkedAt: at, error: `cần ${ENV}_WEBHOOK_SECRET và PUBLIC_BASE_URL https (hoặc ${ENV}_ALLOW_POLLING=1 khi chạy thử)` };
      return false;
    }
    if (secret && !/^https:\/\//.test(baseUrl())) {
      hookState = { ok: false, checkedAt: at, error: 'webhook cần PUBLIC_BASE_URL dạng https://' };
      return false;
    }
    const what = secret ? 'setWebhook' : 'deleteWebhook';
    const idAtStart = bot.id;
    const res = await safeCall(what, secret ? a.hookPayload(`${baseUrl()}${a.hookPath}`, secret) : {});
    const ok = a.hookOk(res, what);
    // the bot was refused or replaced meanwhile: this answer is about the old one
    if (bot.id !== idAtStart) return false;
    hookState = { ok, checkedAt: at, botId: ok ? bot.id : null, error: ok ? null : `${what} ${(a.hookDetail && secret && res.status === 200 && res.data && res.data.ok === true ? a.hookDetail(res) : errText(res)).slice(0, 200)}` };
    return ok;
  }
  // nothing is sent and nothing is polled before both steps succeeded; each is retried about once a minute
  // one check at a time: callers that arrive together share its answer
  let readyP = null;
  const ready = () => readyP || (readyP = (async () => (await ensureBot()) && (await setupUpdates()))().finally(() => { readyP = null; }));
  const freshBot = () => Date.now() - bot.verifiedAt <= 2 * RECHECK_MS;
  const isReady = () => canSend() && !!bot.username && hookState.ok && hookState.botId === bot.id;

  // ---- linking ----
  function createLinkCode(db, shopId) {
    const code = crypto.randomBytes(5).toString('hex').toUpperCase();
    let link = linkOf(db, shopId);
    if (!link) {
      link = { id: NAME === 'telegram' ? shopId : `${NAME}:${shopId}`, channel: NAME, shopId, chatId: null, linkedAt: null, createdAt: nowIso() };
      allLinks(db).push(link);
    }
    link.codeHash = hmac(shopId, code);
    link.codeTv = tvOf(shopOf(db, shopId));
    link.codeBot = bot.id;
    link.codeExpiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
    link.updatedAt = nowIso();
    return { code, expiresAt: link.codeExpiresAt };
  }

  function unlink(db, shopId, reason) {
    const link = linkOf(db, shopId);
    if (!link) return false;
    const had = !!link.chatId;
    Object.assign(link, { chatId: null, linkedAt: null, codeHash: null, codeExpiresAt: null, codeBot: null, unlinkedReason: reason || 'SHOP', version: ver(link) + 1, updatedAt: nowIso() });
    for (const m of outbox(db)) if (m.shopId === shopId && m.status === 'PENDING') Object.assign(m, { status: 'CANCELLED', lastError: 'UNLINKED', leaseUntil: null, updatedAt: nowIso() });
    return had;
  }

  // what the shop may see about its own link: never the chat id
  function statusFor(db, shopId) {
    const link = linkOf(db, shopId);
    const mine = outbox(db).filter((m) => m.shopId === shopId);
    const live = linkLive(db, link);
    return {
      available: available() && shopAllowed(shopId),
      label: a.label,
      botUsername: bot.username || null,
      // where the owner opens the bot, when the app has an address for it
      botLink: (bot.username && a.botLink && a.botLink(bot.username, env)) || null,
      linked: live,
      linkedAt: (live && link.linkedAt) || null,
      unlinkedReason: link && !live ? link.unlinkedReason || (link.chatId ? 'RELINK' : null) : null,
      codePending: !!(link && link.codeHash && Date.parse(link.codeExpiresAt) > Date.now()),
      pending: mine.filter((m) => m.status === 'PENDING').length,
      failed: mine.filter((m) => m.status === 'DEAD').length
    };
  }

  // wrong codes per chat: 5 per 10 minutes
  const wrongCodes = new Map();
  // Answers to people writing to the bot cost what an alert costs (rate limit, monthly quota), so anything that
  // is not the result of a valid action is rationed: per chat, and for the whole bot per hour.
  const lastInfo = new Map();
  let infoHour = { start: 0, n: 0 };
  function infoAllowed(chatId) {
    const now = Date.now();
    if (lastInfo.size > 2000) for (const [k, v] of lastInfo) if (now - v > 3600 * 1000) lastInfo.delete(k);
    if (now - (lastInfo.get(chatId) || 0) < (a.replyEveryMs || 5000)) return false;
    if (now - infoHour.start > 3600 * 1000) infoHour = { start: now, n: 0 };
    if (infoHour.n >= (a.repliesPerHour || 600)) return false;
    infoHour.n += 1;
    lastInfo.set(chatId, now);
    return true;
  }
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

  // One incoming update (webhook or polling). Returns the reply to send, if any. Never throws.
  function handleUpdate(db, update) {
    const u = a.parse(update);
    db.meta = db.meta || {};
    if (!u || u.id == null) return null;
    // Updates can arrive out of order and numbering can restart, so "already handled" is a list of
    // recent ids, not "lower than the highest seen".
    const now = Date.now();
    const seen = (Array.isArray(db.meta[mk('SeenUpdates')]) ? db.meta[mk('SeenUpdates')] : []).filter((x) => now - x.at < SEEN_KEEP_MS).slice(-SEEN_MAX);
    if (seen.some((x) => x.id === u.id)) return null;
    seen.push({ id: u.id, at: now });
    db.meta[mk('SeenUpdates')] = seen;
    db.meta[mk('LastUpdateId')] = u.id;
    db.meta[mk('LastUpdateAt')] = nowIso();
    // groups and channels are refused: an order alert must reach one person
    if (u.chatId == null || typeof u.text !== 'string' || !u.private) return null;
    const chatId = u.chatId;
    const reply = (text) => ({ chatId, text });
    // "info": help, wrong code, nothing to stop. Rationed, and dropped first when the month's quota runs low
    const info = (text) => (infoAllowed(chatId) ? { chatId, text, info: true } : null);
    const text = u.text.trim().slice(0, 100);
    if (/^\/?stop\b/i.test(text)) {
      let n = 0;
      for (const l of links(db)) {
        if (l.chatId === chatId && unlink(db, l.shopId, 'STOP')) {
          n += 1;
          audit(db, { actor: 'shop', action: `${ENV}_UNLINKED`, shopId: l.shopId, detail: `/stop in ${a.label}` });
        }
      }
      return n ? reply('Đã hủy liên kết. Bạn sẽ không nhận thông báo đơn mới ở đây nữa.') : info('Chat này chưa liên kết với cửa hàng nào.');
    }
    const m = text.match(/^(?:\/start(?:@\w+)?\s+)?([0-9A-Fa-f]{10})$/);
    if (!m) return a.helpReply === false ? null : info(`Mở Kênh Chủ Shop > Hồ sơ > Thông báo ${a.label}, bấm "Lấy mã liên kết" rồi gửi mã đó vào đây.`);
    if (tooManyWrong(chatId)) {
      // said once; after that the chat gets silence until the 10 minutes pass
      const e = wrongCodes.get(chatId);
      if (e.told) return null;
      const r = info('Bạn nhập sai mã quá nhiều lần. Vui lòng thử lại sau 10 phút.');
      if (r) e.told = true;
      return r;
    }
    const code = m[1].toUpperCase();
    const link = links(db).find((l) => {
      if (!l.codeHash) return false;
      const h = hmac(l.shopId, code);
      return l.codeHash.length === h.length && crypto.timingSafeEqual(Buffer.from(l.codeHash), Buffer.from(h));
    });
    const shop = link && shopOf(db, link.shopId);
    // the code dies with the password it was issued under, and opens nothing on another bot
    if (!link || !(Date.parse(link.codeExpiresAt) > Date.now()) || !shopOk(shop) || !shopAllowed(link.shopId) || Number(link.codeTv) !== tvOf(shop) || !bot.id || link.codeBot !== bot.id) {
      noteWrong(chatId);
      return info('Mã không đúng hoặc đã hết hạn. Vui lòng lấy mã mới trong Kênh Chủ Shop.');
    }
    // alerts written for the previous chat are not carried over to the new one
    if (link.chatId !== chatId) for (const o of outbox(db)) if (o.shopId === link.shopId && o.status === 'PENDING') Object.assign(o, { status: 'CANCELLED', lastError: 'LINK_CHANGED', leaseUntil: null, updatedAt: nowIso() });
    Object.assign(link, { chatId, botId: bot.id, linkedAt: nowIso(), tv: tvOf(shop), codeHash: null, codeExpiresAt: null, codeTv: null, codeBot: null, unlinkedReason: null, version: ver(link) + 1, updatedAt: nowIso() });
    audit(db, { actor: 'shop', action: `${ENV}_LINKED`, shopId: link.shopId, detail: 'one-time code used' });
    return reply(`Đã liên kết với cửa hàng "${String(shop.shopName || '').slice(0, 80)}". Bạn sẽ nhận thông báo khi có đơn mới. Gửi /stop để hủy.`);
  }

  // ---- outbox ----
  // bare: without the shop name, for a service that refused the full text because of its content
  function buildText(db, event, rec, shopId, bare) {
    const shop = shopOf(db, shopId);
    const at = !bare && shop && shop.shopName ? `\nCửa hàng: ${String(shop.shopName).slice(0, 80)}` : '';
    const open = /^https:\/\//.test(baseUrl()) ? `\nMở Kênh Chủ Shop để xử lý: ${baseUrl()}/` : '\nMở Kênh Chủ Shop để xử lý.';
    if (event === 'TEST') return `Siri Nono: tin nhắn thử. Thông báo đơn mới qua ${a.label} đang hoạt động.${at}`;
    if (event === 'ERRAND_NEW') return `Siri Nono: Yêu cầu Đi chợ hộ mới #${rec.code}${at}${rec.budget ? `\nNgân sách: ${vnd(rec.budget)}` : ''}${open}`;
    return `Siri Nono: Đơn hàng mới #${rec.orderCode}${at}\nTổng tiền: ${vnd(rec.totalAmount)}\nThanh toán: ${PAY_LABEL[rec.paymentMethod] || 'Khác'}${open}`;
  }

  // altLinks: the shop's links on the other apps when the order came in; an alert is handed over only to one of those
  function push(db, shopId, event, code, text, bareText, failoverOf, altLinks) {
    // nothing is queued while nothing can be sent (no token, switched off, development):
    // otherwise a pile of old alerts would go out the moment sending is turned on
    if (!canSend()) return null;
    const link = linkOf(db, shopId);
    if (!linkLive(db, link)) return null;
    const dedupeKey = event === 'TEST' ? `TEST:${NAME}:${shopId}:${Date.now()}` : `${event}:${NAME}:${shopId}:${code}`;
    const dup = outbox(db).find((m) => m.dedupeKey === dedupeKey);
    if (dup) return dup;
    const row = { id: `${a.idPrefix}_${crypto.randomBytes(8).toString('hex')}`, channel: NAME, dedupeKey, shopId, linkVersion: ver(link), botId: link.botId || null, event, orderCode: code || '', text: String(text).slice(0, a.maxText || 4000), bareText: bareText ? String(bareText).slice(0, a.maxText || 4000) : null, failoverOf: failoverOf || null, altLinks: altLinks || null, status: 'PENDING', attempts: 0, nextAt: nowIso(), leaseUntil: null, lastError: null, messageId: null, createdAt: nowIso(), updatedAt: nowIso() };
    allOutbox(db).push(row);
    return row;
  }

  // called from createNotification, before the order is saved: the alert is stored together with the order
  function enqueueForNotification(db, notif, altLinks) {
    try {
      const event = notif && notif.recipientType === 'SHOP' && EVENTS[notif.type];
      if (!event) return null;
      const rec = event === 'ORDER_NEW' ? (db.orders || []).find((o) => o.id === notif.orderId) : (db.errands || []).find((e) => e.id === notif.orderId);
      if (!rec) return null;
      const shopId = notif.recipientId;
      return push(db, shopId, event, rec.orderCode || rec.code, buildText(db, event, rec, shopId), buildText(db, event, rec, shopId, true), null, altLinks);
    } catch (_) {
      return null; // an alert must never break an order
    }
  }

  const enqueueTest = (db, shopId) => push(db, shopId, 'TEST', '', buildText(db, 'TEST', null, shopId), buildText(db, 'TEST', null, shopId, true));
  // an alert another channel could not deliver, taken over as it was written (its age included)
  // Only to the chat this shop had linked here when the order came in (not one linked since), and not when the
  // same alert already ended here (dead, cancelled): then nothing is handed over and the first app's row says so.
  const linkStamp = (db, shopId) => {
    const l = linkOf(db, shopId);
    return linkLive(db, l) ? { version: ver(l), botId: l.botId || null } : null;
  };
  function takeOver(db, m, from) {
    const was = m.altLinks && m.altLinks[NAME];
    const now = linkStamp(db, m.shopId);
    if (!was || !now || was.version !== now.version || was.botId !== now.botId) return null;
    const key = `${m.event}:${NAME}:${m.shopId}:${m.orderCode}`;
    const dup = outbox(db).find((x) => x.dedupeKey === key);
    if (dup) return dup.status === 'PENDING' || dup.status === 'SENT' ? dup : null;
    const row = push(db, m.shopId, m.event, m.orderCode, m.text, m.bareText, from);
    if (row) row.createdAt = m.createdAt;
    return row;
  }

  // why a waiting alert may no longer be sent, or '' when it may
  function stale(db, m) {
    // the server now speaks for another bot: the old bot's alerts cannot go out here
    if (bot.id && m.botId && m.botId !== bot.id) return 'BOT_CHANGED';
    const link = linkOf(db, m.shopId);
    if (!linkLive(db, link)) return 'SHOP_OR_LINK_INACTIVE';
    if (ver(link) !== Number(m.linkVersion)) return 'LINK_CHANGED';
    if (bot.id && (m.botId || null) !== bot.id) return 'BOT_CHANGED';
    return '';
  }
  // 24 hours from the moment the order came in, however often the alert is put back in the queue
  const bornAt = (m) => Date.parse(m.createdAt);

  // ---- monthly quota (services that count every message, e.g. Zalo) ----
  // The count is this server's own, by calendar month (UTC+7). The service's real limit and reset day are
  // not assumed: when the service says the quota is used up, the channel is paused until Admin reopens it.
  const monthNow = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
  const quotaOf = (db) => {
    const q = db.meta && db.meta[mk('Quota')];
    return q && q.month === monthNow() ? q : { month: monthNow(), used: 0 };
  };
  const monthlyLimit = () => (a.quota ? Math.max(0, Math.floor(Number(env('MONTHLY_LIMIT')) || 0)) : 0);
  // the last fifth of the month's budget is kept for order alerts: no test messages, no answers to wrong codes
  const budgetTight = (db) => !!monthlyLimit() && quotaOf(db).used >= Math.floor(monthlyLimit() * 0.8);
  const budgetGone = (db) => !!monthlyLimit() && quotaOf(db).used >= monthlyLimit();
  const holding = (db) => blocked(db) || budgetGone(db);

  function noteCooldown(db, waitSec) {
    const wait = Math.min(MAX_COOLDOWN_MS, Math.max(1, Number(waitSec) || 30) * 1000);
    db.meta = db.meta || {};
    db.meta[mk('429')] = (Number(db.meta[mk('429')]) || 0) + 1;
    db.meta[mk('CooldownUntil')] = new Date(Date.now() + wait).toISOString();
    return wait;
  }
  // the service no longer accepts this bot (token revoked, wrong address): stop everything until getMe passes again
  function halt(why) {
    bot = { id: null, username: null, checkedAt: Date.now(), verifiedAt: 0, error: why };
    hookState = { ok: false, error: null, checkedAt: 0, botId: null };
  }

  // The one place a message leaves the server (alerts, test messages, answers). What the service says about
  // the bot as a whole (slow down, quota used up, token refused) is acted on here, whatever became of the
  // message it was said about.
  async function deliver(chatId, text) {
    if (a.quota) {
      // Every call counts, whatever comes back (timeouts included: it may have arrived). The message is counted
      // before the call, in the same step as the check, so two senders cannot both take the last one.
      const db = loadDb();
      if (pausedInfo(db) || budgetGone(db)) return { r: { kind: 'held' }, err: 'HELD' };
      db.meta = db.meta || {};
      db.meta[mk('Quota')] = { month: quotaOf(db).month, used: quotaOf(db).used + 1 };
      saveDb(db);
    }
    const res = await safeCall('sendMessage', a.sendPayload(chatId, text));
    let r = a.classify(res);
    // May have arrived: no answer in time, connection cut, an HTTP 200 that says neither yes nor no, or a yes
    // without a message id. Such an alert is not sent again, handed over or requeued (no double alerts);
    // the shop still has it in the shop channel and Admin sees it marked.
    const how = String((res.data && res.data.description) || '');
    if ((res.status === 0 && how !== 'NOT_SENT') || res.status === 502 || res.status === 504 || (res.status === 200 && r.kind === 'retry' && !(res.data && res.data.ok === false)) || (r.kind === 'sent' && (r.messageId == null || r.messageId === ''))) {
      r = { kind: 'unsure', desc: res.status === 0 ? how : res.status !== 200 ? 'gateway' : r.kind === 'sent' ? 'no message_id' : 'unclear answer' };
    }
    const err = (r.kind === 'unsure' ? `${res.status} ${r.desc}` : a.errText ? a.errText(res) : `${res.status} ${String(r.desc || '')}`.trim()).slice(0, 140);
    if (r.kind === 'rate' || r.kind === 'quota') {
      const db = loadDb();
      db.meta = db.meta || {};
      if (r.kind === 'rate') r.waitMs = noteCooldown(db, r.wait);
      if (r.kind === 'quota' && !pausedInfo(db)) {
        db.meta[mk('Paused')] = { reason: 'QUOTA', since: nowIso(), detail: err };
        audit(db, { actor: 'system', action: `${ENV}_PAUSED`, detail: `quota: ${err}` });
      }
      saveDb(db);
    }
    if (r.kind === 'halt') halt(`sendMessage ${err}`);
    return { r, err };
  }

  // the channel cannot deliver for now (bot refused, quota used up): what is waiting goes to the shop's other app, if it has one
  function moveWaiting(db) {
    let n = 0;
    for (const m of outbox(db)) {
      if (m.status !== 'PENDING' || !giveUp(db, m)) continue;
      Object.assign(m, { status: 'CANCELLED', lastError: 'FAILOVER', leaseUntil: null, updatedAt: nowIso() });
      n += 1;
    }
    return n;
  }

  let running = false;
  // Sends what is due. Returns { sent, retried, dead, cancelled }.
  async function processOutbox() {
    const out = { sent: 0, retried: 0, dead: 0, cancelled: 0 };
    if (running || !canSend()) return out;
    running = true;
    try {
      const up = await ready();
      const now = Date.now();
      let db = loadDb();
      if (!up || pausedInfo(db) || budgetGone(db)) {
        // only when the channel is known to be down, not while it is merely being checked
        if ((bot.error || hookState.error || pausedInfo(db) || budgetGone(db)) && moveWaiting(db)) saveDb(db);
      }
      let dirty = false;
      const close = (m, status, err) => {
        Object.assign(m, { status, lastError: err || null, leaseUntil: null, updatedAt: nowIso() });
        dirty = true;
      };
      const due = [];
      for (const m of outbox(db)) {
        if (m.status !== 'PENDING') continue;
        if (now - bornAt(m) > MAX_AGE_MS) {
          close(m, 'DEAD', 'EXPIRED');
          out.dead += 1;
          continue;
        }
        // the server stopped while this alert was being sent: it may have arrived, so it is not sent again
        if (m.sendingAt && !(m.leaseUntil && Date.parse(m.leaseUntil) > now)) {
          Object.assign(m, { status: 'DEAD', maybeSent: true, sendingAt: null, leaseUntil: null, lastError: 'UNSURE 0 RESTART', updatedAt: nowIso() });
          dirty = true;
          out.dead += 1;
          continue;
        }
        const why = stale(db, m);
        if (why) {
          // another bot: handed to the other app, or kept as failed for Admin when it could not be
          const moved = why === 'BOT_CHANGED' && giveUp(db, m);
          if (why === 'BOT_CHANGED') close(m, moved ? 'CANCELLED' : 'DEAD', moved ? 'BOT_CHANGED · FAILOVER' : 'BOT_CHANGED');
          else close(m, 'CANCELLED', why);
          if (m.status === 'DEAD') out.dead += 1;
          else out.cancelled += 1;
          continue;
        }
        if (Date.parse(m.nextAt) > now || (m.leaseUntil && Date.parse(m.leaseUntil) > now)) continue;
        if (due.length < 20) due.push(m.id);
      }
      const before = allOutbox(db).length;
      db.telegramOutbox = allOutbox(db).filter((m) => !isMine(m) || m.status === 'PENDING' || now - Date.parse(m.updatedAt || m.createdAt) < KEEP_DONE_MS);
      if (db.telegramOutbox.length !== before) dirty = true;
      if (dirty) saveDb(db);
      // the queue is swept (expired, no longer valid) even while nothing can be sent
      if (!up) return out;

      for (const id of due) {
        db = loadDb();
        // looked at again before every message: the limits are for the whole bot, and an earlier answer in this
        // round (or to a reply sent meanwhile) may have closed the channel
        if (!isReady() || holding(db)) break;
        let m = outbox(db).find((x) => x.id === id);
        if (!m || m.status !== 'PENDING') continue;
        // the shop may have been suspended or unlinked a moment ago
        const why = stale(db, m);
        if (why) {
          const moved = why === 'BOT_CHANGED' && giveUp(db, m);
          if (why === 'BOT_CHANGED') Object.assign(m, { status: moved ? 'CANCELLED' : 'DEAD', lastError: moved ? 'BOT_CHANGED · FAILOVER' : 'BOT_CHANGED', leaseUntil: null, updatedAt: nowIso() });
          else Object.assign(m, { status: 'CANCELLED', lastError: why, leaseUntil: null, updatedAt: nowIso() });
          if (m.status === 'DEAD') out.dead += 1;
          else out.cancelled += 1;
          saveDb(db);
          continue;
        }
        const link = linkOf(db, m.shopId);
        const sentTo = { chatId: link.chatId, version: ver(link) };
        m.attempts += 1;
        m.leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
        m.sendingAt = nowIso();
        m.updatedAt = nowIso();
        saveDb(db);
        const { r, err } = await deliver(link.chatId, m.text);
        db = loadDb();
        m = outbox(db).find((x) => x.id === id);
        if (m) m.sendingAt = null;
        // unlinked or cancelled while the answer was on its way: the row is closed already; what the answer
        // said about the bot itself was handled in deliver()
        if (!m || m.status !== 'PENDING') {
          if (['rate', 'quota', 'halt', 'held'].includes(r.kind)) break;
          continue;
        }
        const linkNow = linkOf(db, m.shopId);
        const sameLink = !!linkNow && linkNow.chatId === sentTo.chatId && ver(linkNow) === sentTo.version;
        const dead = (why2) => {
          Object.assign(m, { status: 'DEAD', leaseUntil: null, lastError: why2, updatedAt: nowIso() });
          out.dead += 1;
          // a clear "no" from this app: the shop's other app gets the alert (and this row is never requeued)
          if (giveUp(db, m)) Object.assign(m, { failedOver: true, lastError: `${why2} · FAILOVER`.slice(0, 160) });
        };
        if (r.kind === 'sent') {
          Object.assign(m, { status: 'SENT', messageId: r.messageId == null ? null : String(r.messageId), sentAt: nowIso(), leaseUntil: null, lastError: null, updatedAt: nowIso() });
          out.sent += 1;
        } else if (r.kind === 'rate') {
          // rate limited: wait as told; this is not the message's fault, so it does not use up an attempt
          Object.assign(m, { attempts: m.attempts - 1, nextAt: new Date(Date.now() + r.waitMs).toISOString(), leaseUntil: null, lastError: '429', updatedAt: nowIso() });
          out.retried += 1;
          saveDb(db);
          break; // the limit is per bot: stop this round
        } else if (r.kind === 'unsure') {
          // accepted without a message id: counted as probably delivered, neither retried nor handed over
          Object.assign(m, { status: 'DEAD', maybeSent: true, leaseUntil: null, lastError: `UNSURE ${err}`.slice(0, 160), updatedAt: nowIso() });
          out.dead += 1;
        } else if (r.kind === 'quota' || r.kind === 'halt' || r.kind === 'held') {
          // the bot itself was refused or has no messages left: the alert goes to the shop's other app, or
          // waits here (inside its 24 hours); Admin is told either way
          Object.assign(m, { attempts: m.attempts - 1, nextAt: new Date(Date.now() + 60 * 1000).toISOString(), leaseUntil: null, lastError: err, updatedAt: nowIso() });
          out.retried += 1;
          moveWaiting(db);
          saveDb(db);
          break;
        } else if (r.kind === 'content' && m.bareText && m.text !== m.bareText) {
          // the service refused the text itself: once more without the shop name, at once
          Object.assign(m, { text: m.bareText, attempts: m.attempts - 1, nextAt: nowIso(), leaseUntil: null, lastError: err, updatedAt: nowIso() });
          out.retried += 1;
        } else if (r.kind === 'unlink' || r.kind === 'dead' || r.kind === 'content') {
          dead(err);
          // the owner blocked the bot or the chat is gone: stop sending to it, but only when the answer
          // is about the chat that is still linked: a re-linked shop keeps its new chat
          if (r.kind === 'unlink' && sameLink) for (const o of outbox(db)) if (o.shopId === m.shopId && o.status === 'PENDING') giveUp(db, o);
          if (r.kind === 'unlink' && sameLink && unlink(db, m.shopId, 'BLOCKED')) {
            audit(db, { actor: 'system', action: `${ENV}_UNLINKED`, shopId: m.shopId, detail: 'bot blocked or chat gone' });
          }
        } else if (m.attempts >= MAX_ATTEMPTS) {
          // no clear answer after every attempt: not handed to the other app, the message may have arrived
          Object.assign(m, { status: 'DEAD', leaseUntil: null, lastError: err, updatedAt: nowIso() });
          out.dead += 1;
        } else {
          Object.assign(m, { nextAt: new Date(Date.now() + backoffMs(m.attempts)).toISOString(), leaseUntil: null, lastError: err, updatedAt: nowIso() });
          out.retried += 1;
        }
        saveDb(db);
      }
    } catch (err) {
      console.error(`[${NAME}] outbox round failed:`, String(err && err.message).slice(0, 200));
    } finally {
      running = false;
    }
    return out;
  }

  // an answer to somebody writing to the bot: same gate, same limits as the alerts
  async function sendReply(r) {
    if (!r || !isReady()) return false;
    const db = loadDb();
    if (holding(db) || (r.info && budgetTight(db))) return false;
    return (await deliver(r.chatId, r.text)).r.kind === 'sent'; // a lost reply only means the owner asks again
  }

  function applyUpdates(updates) {
    const db = loadDb();
    const replies = [];
    const snap = () => JSON.stringify([db.meta && db.meta[mk('SeenUpdates')], links(db), outbox(db).map((m) => m.status)]);
    const before = snap();
    for (const u of updates) {
      try {
        const r = handleUpdate(db, u);
        if (r) replies.push(r);
      } catch (_) {
        /* skip a malformed update */
      }
    }
    if (snap() !== before) saveDb(db);
    return replies;
  }

  function notePollError(err) {
    const db = loadDb();
    db.meta = db.meta || {};
    const cur = db.meta[mk('PollError')] || null;
    if ((cur && cur.error) === err) return;
    db.meta[mk('PollError')] = err ? { error: err, since: nowIso() } : null;
    saveDb(db);
  }

  let polling = false;
  // after failed polls the next one waits: as told (429 retry_after), else 5 s doubling up to 10 minutes
  let hookChanged = 0;
  let pollFails = 0;
  let pollWaitUntil = 0;
  async function pollOnce() {
    if (polling || !canSend() || webhookSecret() || Date.now() < pollWaitUntil) return 0;
    polling = true;
    try {
      // same rule as the webhook: updates wait until the bot was confirmed recently
      if (!(await ready()) || !freshBot()) return 0;
      const askedFor = bot.id;
      const res = await safeCall('getUpdates', a.pollRequest(loadDb().meta || {}));
      const p = a.pollResult(res);
      // the bot changed or was refused while the answer was on its way: neither its updates nor its errors count
      if (bot.id !== askedFor) return 0;
      pollFails = p.ok ? 0 : pollFails + 1;
      // (one failure on its own is retried at the normal pace)
      pollWaitUntil = p.ok ? 0 : Date.now() + (p.wait ? Math.min(p.wait, 24 * 3600) * 1000 : pollFails < 2 ? 0 : Math.min(10 * 60 * 1000, 5000 * 2 ** Math.min(pollFails - 2, 7)));
      // e.g. 401 (token revoked) or 409 (a webhook is still registered): linking is dead until fixed, so Admin must see it
      notePollError(p.ok ? null : errText(res).slice(0, 140));
      // a webhook is registered after all: set the update channel up again on the next round
      if (!p.ok && p.resetHook) hookState = { ok: false, error: null, checkedAt: 0, botId: null };
      if (!p.ok && p.halt) halt(`getUpdates ${errText(res).slice(0, 120)}`);
      if (!p.list.length) return 0;
      for (const r of applyUpdates(p.list)) await sendReply(r);
      return p.list.length;
    } catch (_) {
      return 0;
    } finally {
      polling = false;
    }
  }

  function adminSummary(db) {
    const box = outbox(db);
    const pending = box.filter((m) => m.status === 'PENDING');
    const oldest = pending.reduce((x, m) => (!x || m.createdAt < x ? m.createdAt : x), null);
    const shops = new Map((db.shops || []).map((s) => [s.id, s.shopName]));
    const meta = db.meta || {};
    return {
      channel: NAME,
      configured: configured(),
      enabled: enabled(),
      pilotShops: pilotShops().includes('*') ? '*' : pilotShops().length,
      sending: canSend(),
      ready: isReady(),
      botUsername: bot.username,
      paused: pausedInfo(db),
      // messages this server sent this month, for services with a monthly quota; limit 0 = not told
      quota: a.quota ? { ...quotaOf(db), limit: monthlyLimit(), tight: budgetTight(db), gone: budgetGone(db) } : null,
      // botError: either step failed; hookError tells the two apart
      botError: canSend() ? bot.error || hookState.error || null : null,
      hookError: canSend() ? hookState.error || null : null,
      // webhook: when it was last registered or confirmed, and how often it had been changed from outside
      hookCheckedAt: webhookSecret() && hookState.ok ? new Date(hookState.checkedAt).toISOString() : null,
      hookChanged,
      pollError: (!webhookSecret() && meta[mk('PollError')]) || null,
      cooldownUntil: cooling(db) ? meta[mk('CooldownUntil')] : null,
      mode: webhookSecret() ? 'webhook' : 'polling',
      linkedShops: links(db).filter((l) => linkLive(db, l)).length,
      // which shops are linked, so Admin can cut one off; never the chat id
      links: links(db)
        .filter((l) => l.chatId)
        .map((l) => ({ shopId: l.shopId, shopName: shops.get(l.shopId) || '', linkedAt: l.linkedAt, active: linkLive(db, l) })),
      pending: pending.length,
      oldestPendingAt: oldest,
      dead: box.filter((m) => m.status === 'DEAD').length,
      sent: box.filter((m) => m.status === 'SENT').length,
      rateLimited: Number(meta[mk('429')]) || 0,
      failures: box
        .filter((m) => m.status === 'DEAD')
        .sort((x, y) => (x.updatedAt < y.updatedAt ? 1 : -1))
        .slice(0, 20)
        .map((m) => ({ shopId: m.shopId, shopName: shops.get(m.shopId) || '', event: m.event, orderCode: m.orderCode, attempts: m.attempts, error: m.lastError, at: m.updatedAt, maybeSent: !!m.maybeSent, failedOver: !!m.failedOver }))
    };
  }

  function registerRoutes(app, { requireMemberShop, requireAdmin, createRateLimiter, recordAuditLog }) {
    audit = recordAuditLog;
    const linkLimiter = createRateLimiter(Number(env('LINK_LIMIT')) || 10, 15 * 60 * 1000);
    const hookLimiter = createRateLimiter(600, 60 * 1000);
    const badHookLimiter = createRateLimiter(60, 60 * 1000);
    const lastTest = new Map();
    const testEveryMs = a.testEveryMs || 60 * 1000;
    const testsToday = new Map();
    const off = (res) => res.status(503).json({ error: `Hệ thống chưa bật thông báo ${a.label}.`, code: `${ENV}_NOT_CONFIGURED` });
    const me = `/api/shops/me/${NAME}`;

    app.get(me, requireMemberShop, (req, res) => res.json(statusFor(loadDb(), req.shop.id)));

    app.post(`${me}/link-code`, requireMemberShop, linkLimiter, async (req, res) => {
      if (!available() || !shopAllowed(req.shop.id)) return off(res);
      const tv = tvOf(req.shop);
      // no code is handed out until the service has confirmed which bot this server speaks for
      // (and the service must have confirmed it lately: the webhook takes nothing from a bot unconfirmed for 20 minutes)
      if (!(await ready()) || !freshBot()) return res.status(503).json({ error: `Chưa kết nối được với bot ${a.label}. Vui lòng thử lại sau ít phút.`, code: `${ENV}_BOT_UNVERIFIED` });
      const db = loadDb();
      // the wait above took time: the sign-in that asked must still be good (password not changed, shop not suspended)
      const shop = shopOf(db, req.shop.id);
      if (!shopOk(shop) || tvOf(shop) !== tv) return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', code: 'SESSION_EXPIRED' });
      const r = createLinkCode(db, req.shop.id);
      recordAuditLog(db, { actor: 'shop', action: `${ENV}_LINK_CODE`, shopId: req.shop.id, detail: 'issued' });
      saveDb(db);
      res.status(201).json({ ...r, ...statusFor(db, req.shop.id) });
    });

    app.post(`${me}/test`, requireMemberShop, linkLimiter, (req, res) => {
      if (!available() || !shopAllowed(req.shop.id)) return off(res);
      const db = loadDb();
      if (bot.error || (canSend() && !isReady())) return res.status(503).json({ error: `Bot ${a.label} của hệ thống chưa sẵn sàng. Vui lòng thử lại sau.`, code: `${ENV}_BOT_UNVERIFIED` });
      if (holding(db) || budgetTight(db)) return res.status(503).json({ error: `Kênh ${a.label} đang tạm dừng hoặc sắp hết hạn mức tin nhắn. Vui lòng thử lại sau.`, code: `${ENV}_PAUSED` });
      const last = lastTest.get(req.shop.id) || 0;
      if (Date.now() - last < testEveryMs) return res.status(429).json({ error: `Mỗi ${Math.round(testEveryMs / 60000)} phút chỉ gửi thử được một lần.`, code: 'RATE_LIMITED' });
      const day = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
      const used = testsToday.get(req.shop.id);
      if (a.testsPerDay && used && used.day === day && used.n >= a.testsPerDay) return res.status(429).json({ error: `Mỗi ngày chỉ gửi thử được ${a.testsPerDay} lần qua ${a.label}.`, code: 'RATE_LIMITED' });
      if (!canSend()) return res.status(503).json({ error: `Máy chủ đang ở chế độ thử, không gửi tin ${a.label} thật.`, code: `${ENV}_NOT_SENDING` });
      const row = enqueueTest(db, req.shop.id);
      if (!row) return res.status(409).json({ error: `Cửa hàng chưa liên kết ${a.label}.`, code: `${ENV}_NOT_LINKED` });
      lastTest.set(req.shop.id, Date.now());
      testsToday.set(req.shop.id, { day, n: used && used.day === day ? used.n + 1 : 1 });
      recordAuditLog(db, { actor: 'shop', action: `${ENV}_TEST`, shopId: req.shop.id, detail: 'queued' });
      saveDb(db);
      res.status(202).json({ queued: true });
    });

    app.delete(me, requireMemberShop, (req, res) => {
      const db = loadDb();
      const had = unlink(db, req.shop.id, 'SHOP');
      if (had) recordAuditLog(db, { actor: 'shop', action: `${ENV}_UNLINKED`, shopId: req.shop.id, detail: 'by shop' });
      saveDb(db);
      res.json(statusFor(db, req.shop.id));
    });

    app.get(`/api/admin/${NAME}`, requireAdmin, (req, res) => res.json(adminSummary(loadDb())));

    // Admin cuts one shop off (lost phone, staff left); the shop can link again with a new code
    app.delete(`/api/admin/${NAME}/links/:shopId`, requireAdmin, (req, res) => {
      const db = loadDb();
      const shopId = String(req.params.shopId || '');
      const l = linkOf(db, shopId);
      if (!l || !l.chatId) return res.status(404).json({ error: `Cửa hàng này chưa liên kết ${a.label}.` });
      unlink(db, shopId, 'ADMIN');
      recordAuditLog(db, { actor: 'admin', action: `${ENV}_UNLINKED`, shopId, detail: 'by admin' });
      saveDb(db);
      res.json(adminSummary(db));
    });

    // the service said the quota is used up (or told the bot to wait): Admin reopens the channel once that is sorted
    // out with the service. If it is not, the next message is refused again and the channel closes again.
    app.post(`/api/admin/${NAME}/resume`, requireAdmin, (req, res) => {
      const db = loadDb();
      db.meta = db.meta || {};
      const was = pausedInfo(db);
      if (!was && !cooling(db)) return res.status(409).json({ error: `Kênh ${a.label} không ở trạng thái tạm dừng.`, code: `${ENV}_NOT_PAUSED` });
      // the month's count as the service shows it (Zalo Bot Manager): required after a restore, optional otherwise
      const body = req.body || {};
      const given = body.used;
      const has = given !== undefined && given !== null && given !== '';
      const digits = (typeof given === 'number' && Number.isSafeInteger(given)) || (typeof given === 'string' && /^\d{1,8}$/.test(given.trim()));
      if (a.quota && (has || (was && was.reason === 'RESTORED'))) {
        if (!has || !digits || Number(given) < 0 || Number(given) > 10000000) {
          return res.status(400).json({ error: `Nhập số tin ${a.label} đã dùng trong tháng này (số nguyên từ 0), xem trong trang quản lý bot.`, code: `${ENV}_USED_REQUIRED` });
        }
      }
      const before = quotaOf(db).used;
      if (a.quota && has) db.meta[mk('Quota')] = { month: monthNow(), used: Number(given) };
      db.meta[mk('Paused')] = null;
      db.meta[mk('CooldownUntil')] = null;
      recordAuditLog(db, { actor: 'admin', action: `${ENV}_RESUMED`, detail: a.quota && has ? `by admin; used ${before} -> ${Number(given)}` : 'by admin' });
      saveDb(db);
      res.json(adminSummary(db));
    });

    // Admin asks for the bot and the webhook to be checked now (getMe, then setWebhook / deleteWebhook)
    app.post(`/api/admin/${NAME}/recheck`, requireAdmin, async (req, res) => {
      if (!canSend()) return res.status(409).json({ error: `Kênh ${a.label} chưa bật.`, code: `${ENV}_NOT_CONFIGURED` });
      await ensureBot(true);
      const ok = bot.username ? await setupUpdates(true) : false;
      const db = loadDb();
      recordAuditLog(db, { actor: 'admin', action: `${ENV}_RECHECK`, detail: ok ? 'ready' : String(bot.error || hookState.error || 'not ready').slice(0, 120) });
      saveDb(db);
      res.json(adminSummary(db));
    });

    // after the cause is fixed (token, network): failed alerts go back in the queue for what is left of their
    // 24 hours since the order, and only those that may still be sent to the link they were written for
    app.post(`/api/admin/${NAME}/requeue`, requireAdmin, (req, res) => {
      if (!isReady()) return res.status(409).json({ error: `Kênh ${a.label} chưa sẵn sàng gửi. Sửa nguyên nhân trước rồi thử lại.`, code: `${ENV}_NOT_READY` });
      const db = loadDb();
      let n = 0;
      for (const m of outbox(db)) {
        if (m.status !== 'DEAD' || m.event === 'TEST' || Date.now() - Date.parse(m.createdAt) > MAX_AGE_MS) continue;
        // not what went to the other app, nor what may have arrived already: those would come twice
        if (m.failedOver || m.maybeSent || stale(db, m)) continue;
        Object.assign(m, { status: 'PENDING', attempts: 0, nextAt: nowIso(), requeuedAt: nowIso(), leaseUntil: null, updatedAt: nowIso() }); // requeuedAt is a record only
        n += 1;
      }
      if (n) {
        recordAuditLog(db, { actor: 'admin', action: `${ENV}_REQUEUE`, detail: `${n} alerts` });
        saveDb(db);
      }
      res.json({ requeued: n, ...adminSummary(db) });
    });

    // the service calls this only when <NAME>_WEBHOOK_SECRET is set; the secret header is the only credential
    // the secret is checked before the rate limit, so calls without it cannot use up the service's share
    const hookSecretOk = (req, res, next) => {
      const secret = webhookSecret();
      const given = String(req.headers[a.hookHeader] || '');
      const x = crypto.createHash('sha256').update(given).digest();
      const y = crypto.createHash('sha256').update(secret).digest();
      // calls without the secret have a small limit of their own
      if (!secret || !enabled() || !crypto.timingSafeEqual(x, y)) return badHookLimiter(req, res, () => res.status(404).json({ error: 'Không tìm thấy API endpoint.' }));
      return next();
    };
    app.post(a.hookPath, hookSecretOk, hookLimiter, (req, res) => {
      // Nothing is linked through a bot this server has not confirmed (getMe failed, wrong bot name): the service
      // is asked to come back later. The update channel itself may still be being set up: some services call
      // this address once while they register it.
      // The bot must also have been confirmed recently (getMe is asked again every 10 minutes).
      if (!bot.id || bot.error || !canSend() || !freshBot()) return res.status(503).json({ ok: false });
      const replies = applyUpdates([req.body || {}]);
      res.json({ ok: true });
      replies.reduce((p, r) => p.then(() => sendReply(r)), Promise.resolve());
    });
  }

  let timers = [];
  function startWorker() {
    if (timers.length || !configured() || !enabled() || isDevMode()) return false;
    const check = () => ready().then((ok) => {
      if (!ok) console.error(`[${NAME}] not ready:`, bot.error || hookState.error || 'waiting');
    });
    check();
    // each failed step is tried again here; processOutbox and pollOnce do nothing until both passed
    timers.push(setInterval(() => { if (!isReady()) check(); }, 60 * 1000));
    timers.push(setInterval(processOutbox, 3000));
    if (!webhookSecret()) timers.push(setInterval(pollOnce, a.pollEveryMs || 3000));
    timers.forEach((t) => t.unref());
    console.log(`[${NAME}] order alerts on (${webhookSecret() ? 'webhook' : 'polling'})`);
    return true;
  }

  function setTransport(fn) {
    if (process.env.NODE_ENV !== 'test') throw new Error('setTransport is for tests only');
    transport = fn;
    bot = { id: null, username: null, checkedAt: 0, verifiedAt: 0, error: null };
    hookState = { ok: false, error: null, checkedAt: 0, botId: null };
    lastInfo.clear();
    infoHour = { start: 0, n: 0 };
    wrongCodes.clear();
    pollFails = 0;
    pollWaitUntil = 0;
  }
  // may an alert be handed to this channel right now, and would it go out without waiting
  const linkedFor = (db, shopId) => canSend() && linkLive(db, linkOf(db, shopId));
  const openFor = (db, shopId) => linkedFor(db, shopId) && isReady() && !bot.error && !pausedInfo(db) && !budgetGone(db) && coolLeft(db) < 60 * 1000;

  const ch = { name: NAME, label: a.label, quota: !!a.quota, linkStamp, metaKeys: META_KEYS.map(mk), ensureBot, setupUpdates, registerRoutes, startWorker, enqueueForNotification, takeOver, linkedFor, openFor, processOutbox, pollOnce, sendReply, handleUpdate, applyUpdates, statusFor, adminSummary, setTransport, configured, buildText, unlink, linkOf };
  giveUp = (db, m) => failover(db, ch, m);
  channels.push(ch);
  return ch;
}

// ---- which app gets the alert ----
// shop.alertMode: a channel name (that app first), 'both', or nothing (the app linked last comes first)
const modeOf = (db, shopId) => String(((db.shops || []).find((s) => s.id === shopId) || {}).alertMode || '');
function orderFor(db, shopId, list) {
  const mode = modeOf(db, shopId);
  const at = (c) => Date.parse((c.linkOf(db, shopId) || {}).linkedAt || '') || 0;
  return list.slice().sort((x, y) => (y.name === mode) - (x.name === mode) || at(y) - at(x));
}

// One alert per order on one app: the shop's first choice when it can send right now, else the other app, else
// the first choice anyway (it waits there). 'both' queues it on every linked app.
function enqueueForNotification(db, notif) {
  const shopId = notif && notif.recipientType === 'SHOP' ? notif.recipientId : null;
  if (!shopId) return [];
  // browser notifications go to every registered device of the shop, outside the one-app choice below
  const pushed = require('./webpush').enqueueForNotification(db, notif);
  const linked = orderFor(db, shopId, channels.filter((c) => c.linkedFor(db, shopId)));
  if (!linked.length) return pushed;
  const pick = modeOf(db, shopId) === 'both' ? linked : [linked.find((c) => c.openFor(db, shopId)) || linked[0]];
  const stamps = {};
  for (const c of linked) stamps[c.name] = c.linkStamp(db, shopId);
  return pick.map((c) => c.enqueueForNotification(db, notif, stamps)).filter(Boolean).concat(pushed);
}

// An alert one app clearly could not deliver goes to the shop's other app, once: never back again, never
// for a test message, and not when the shop already gets everything on both.
function failover(db, from, m) {
  // nor when it may have arrived already (no answer in time, or accepted without a message id)
  if (m.event === 'TEST' || m.failoverOf || m.maybeSent || m.sendingAt || modeOf(db, m.shopId) === 'both') return null;
  if (Date.now() - Date.parse(m.createdAt) > MAX_AGE_MS) return null;
  for (const c of orderFor(db, m.shopId, channels.filter((x) => x !== from && x.openFor(db, m.shopId)))) {
    const row = c.takeOver(db, m, from.name);
    if (row) return row;
  }
  return null;
}

// the shop changed its password or was suspended / rejected: whoever holds the linked chat stops getting alerts
function revokeShop(db, shopId, reason, audit) {
  let n = 0;
  for (const c of channels) {
    const had = c.unlink(db, shopId, reason);
    if (had) {
      n += 1;
      if (audit) audit(db, { actor: 'system', action: `${c.name.toUpperCase()}_UNLINKED`, shopId, detail: reason === 'PASSWORD' ? 'password changed' : 'shop suspended or rejected' });
    }
  }
  const devices = require('./webpush').revokeShop(db, shopId);
  if (devices) {
    n += 1;
    if (audit) audit(db, { actor: 'system', action: 'WEBPUSH_REVOKED', shopId, detail: `${devices} device(s): ${reason === 'PASSWORD' ? 'password changed' : 'shop suspended or rejected'}` });
  }
  return n;
}

function registerRoutes(app, deps) {
  for (const c of channels) c.registerRoutes(app, deps);
  require('./webpush').registerRoutes(app, deps);
  const view = (db, shopId) => ({
    mode: modeOf(db, shopId) || 'auto',
    channels: channels.map((c) => ({ name: c.name, label: c.label, linked: c.statusFor(db, shopId).linked }))
  });
  app.get('/api/shops/me/alerts', deps.requireMemberShop, (req, res) => res.json(view(loadDb(), req.shop.id)));
  // which app comes first when the shop is linked on more than one
  app.put('/api/shops/me/alerts', deps.requireMemberShop, (req, res) => {
    const mode = String((req.body && req.body.mode) || '');
    if (mode !== 'auto' && mode !== 'both' && !channels.some((c) => c.name === mode)) return res.status(400).json({ error: 'Lựa chọn không hợp lệ.', code: 'BAD_MODE' });
    const db = loadDb();
    const shop = (db.shops || []).find((s) => s.id === req.shop.id);
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy cửa hàng.' });
    shop.alertMode = mode === 'auto' ? '' : mode;
    deps.recordAuditLog(db, { actor: 'shop', action: 'ALERT_MODE', shopId: shop.id, detail: mode });
    saveDb(db);
    res.json(view(db, shop.id));
  });
}
const startWorkers = () => channels.map((c) => c.startWorker()).concat(require('./webpush').startWorker());
// what a restore must forget: everything the server remembered about each bot at the time of the backup
const metaKeys = () => channels.flatMap((c) => c.metaKeys);

module.exports = { createChannel, channels, enqueueForNotification, revokeShop, registerRoutes, startWorkers, metaKeys, backoffMs, MAX_ATTEMPTS };

// the channels register themselves; loaded here so that whoever needs alerts gets all of them
require('./telegram');
require('./zalo');
