'use strict';

/**
 * V4.5 API: AI consultation chat (Admin-configured provider, server-side key) and the
 * "Đi chợ hộ" personal-shopping flow: customer list -> shop quote -> customer accepts ->
 * shop buys with receipt -> delivery -> completed.
 */
const crypto = require('crypto');
const { CENTER, MAX_RADIUS_KM } = require('./config');
const { loadDb, saveDb, generateId, getAuthSecret, isShopPubliclyVisible } = require('./store');
const { normalizePhone } = require('./utils/auth');
const { haversineKm, roundKm, computeShipping } = require('./utils/geo');
const ai = require('./ai');
const otp = require('./otp');

const ERRAND_STATUSES = ['REQUESTED', 'QUOTED', 'ACCEPTED', 'BUYING', 'DELIVERING', 'COMPLETED', 'CANCELLED', 'REJECTED'];
const ERRAND_FLOW = {
  REQUESTED: ['REJECTED', 'CANCELLED'],
  ACCEPTED: ['BUYING', 'CANCELLED'],
  BUYING: ['DELIVERING', 'CANCELLED'],
  DELIVERING: ['COMPLETED'],
  QUOTED: ['CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  REJECTED: []
};
const OPEN_STATUSES = ['REQUESTED', 'QUOTED', 'ACCEPTED', 'BUYING', 'DELIVERING'];
// Goods the MVP refuses to buy on behalf of customers
const RESTRICTED_RE = /(thuoc ke don|ke don|khang sinh|thuoc ngu|thuoc tan duoc|vang mieng|vang 9999|nhan vang|kim cuong|dien thoai|laptop|may tinh xach tay|ruou ngoai|thuoc la dien tu|phao|sung|dan duoc|ma tuy|xang dau)/;
const PHONE_RE = /^0\d{9}$/;

function fold(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}
function clean(s, max) {
  return String(s == null ? '' : s).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function money(v, max = 100000000) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

// platform ceilings for requests whose phone is not OTP-verified (a shop cannot raise them)
// env can only lower these limits, never raise them above the platform maximum
const UNVERIFIED_CEILING = Math.min(1000000, Math.max(0, Number(process.env.ERRAND_UNVERIFIED_CEILING) || 1000000));
const QUOTE_TTL_MS = 48 * 3600 * 1000;
// a quote without a valid time (legacy) or dated in the future is treated as expired: the shop re-quotes
const quoteExpired = (x) => {
  if (x.status !== 'QUOTED') return false;
  const t = Date.parse(x.quotedAt);
  const now = Date.now();
  return !Number.isFinite(t) || t > now + 5 * 60 * 1000 || now - t > QUOTE_TTL_MS;
};
const UNVERIFIED_FEES_MAX = Math.min(100000, Math.max(0, Number(process.env.ERRAND_UNVERIFIED_FEES_MAX) || 100000));
function errandSettings(shop) {
  const e = shop.errand || {};
  return {
    enabled: Boolean(e.enabled),
    serviceFee: money(e.serviceFee) ?? 15000,
    maxGoodsValue: money(e.maxGoodsValue) ?? 2000000,
    newCustomerMaxValue: money(e.newCustomerMaxValue) ?? 1000000,
    // phone not proven by OTP: anyone could type someone else's number, so keep the exposure small
    unverifiedMaxValue: Math.min(money(e.unverifiedMaxValue) ?? 300000, UNVERIFIED_CEILING),
    leadMinutes: Math.min(1440, Math.max(30, Math.round(Number(e.leadMinutes) || 120))),
    note: clean(e.note, 300),
    markets: clean(e.markets, 200)
  };
}

function totals(errand) {
  const lines = errand.items || [];
  const quotedGoods = lines.reduce((s, it) => s + (it.available === false ? 0 : (Number(it.quotedUnitPrice) || 0) * (Number(it.quantity) || 0)), 0);
  const actualGoods = lines.reduce((s, it) => s + (it.available === false ? 0 : Number(it.actualAmount) || 0), 0);
  const fees = (Number(errand.serviceFee) || 0) + (Number(errand.shippingFee) || 0);
  return {
    quotedGoods: Math.round(quotedGoods),
    quotedTotal: Math.round(quotedGoods + fees),
    actualGoods: Math.round(actualGoods),
    actualTotal: errand.receipt ? Math.round(actualGoods + fees) : null
  };
}

// Structural check of the whole file (not just magic bytes): PNG chunk walk to IEND with CRC,
// JPEG SOI..EOI with valid segments up to SOS, WebP RIFF size matching the payload
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function validImage(buf) {
  if (!buf || buf.length < 24) return false;
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    let off = 8;
    let first = true;
    let hasData = false;
    while (off + 12 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.slice(off + 4, off + 8).toString('latin1');
      if (off + 12 + len > buf.length) return false;
      if (first && (type !== 'IHDR' || len !== 13)) return false;
      if (first && (buf.readUInt32BE(off + 8) === 0 || buf.readUInt32BE(off + 12) === 0)) return false;
      if (crc32(buf.slice(off + 4, off + 8 + len)) !== buf.readUInt32BE(off + 8 + len)) return false;
      if (type === 'IDAT') hasData = true;
      if (type === 'IEND') return hasData;
      first = false;
      off += 12 + len;
    }
    return false;
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    // phone/Zalo JPEGs may carry padding or metadata after EOI, so only require an EOI near the end
    const tail = buf.slice(Math.max(2, buf.length - 65536));
    if (tail.lastIndexOf(Buffer.from([0xff, 0xd9])) < 0) return false;
    let off = 2;
    let hasFrame = false;
    while (off + 4 <= buf.length) {
      if (buf[off] !== 0xff) return false;
      const marker = buf[off + 1];
      if (marker === 0xda) return hasFrame;
      const len = buf.readUInt16BE(off + 2);
      if (len < 2 || off + 2 + len > buf.length) return false;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) hasFrame = true;
      off += 2 + len;
    }
    return false;
  }
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') {
    return buf.readUInt32LE(4) + 8 === buf.length + (buf.length % 2) && /^VP8[ LX]$/.test(buf.slice(12, 16).toString('latin1'));
  }
  return false;
}

// Fully decode the photo, cap its pixel count, apply EXIF rotation, then re-encode as JPEG.
// Re-encoding drops all metadata (GPS, device) and any bytes appended after the image data.
const RECEIPT_MAX_INPUT_PIXELS = 20 * 1000 * 1000;
const RECEIPT_MAX_EDGE = 2048;
const RECEIPT_MAX_CONCURRENT = 2;
let receiptJobs = 0;
let receiptHook = null;
async function reencodeReceipt(raw) {
  const sharp = require('sharp');
  const img = sharp(raw, { limitInputPixels: RECEIPT_MAX_INPUT_PIXELS, failOn: 'error' });
  const meta = await img.metadata();
  if (!['jpeg', 'png', 'webp'].includes(meta.format) || !meta.width || !meta.height) throw new Error('UNSUPPORTED_IMAGE');
  const out = await img
    .rotate()
    .resize({ width: RECEIPT_MAX_EDGE, height: RECEIPT_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  return `data:image/jpeg;base64,${out.toString('base64')}`;
}

function publicErrand(e, { forShop = false } = {}) {
  const { trackingToken, receiptImage, idempotencyKey, idempotencyKeyHash, ...rest } = require('./utils/recon').stripRecon(e);
  const out = { ...rest, ...totals(e), hasReceiptImage: Boolean(receiptImage) };
  if (!forShop) {
    delete out.customerPhone;
    out.customerPhoneMasked = e.customerPhone ? `${e.customerPhone.slice(0, 3)}****${e.customerPhone.slice(-3)}` : '';
  }
  return out;
}

module.exports = function registerV45Routes(app, deps) {
  const { requireMemberShop, requireAdmin, createRateLimiter, recordAuditLog, createNotification, broadcastNotification, handleSearch } = deps;

  // events queued by a request whose save failed must never leak into the next request
  app.use('/api', (req, res, next) => {
    pendingBroadcasts = [];
    next();
  });

  const chatLimiter = createRateLimiter(Math.max(1, Number(process.env.CHAT_IP_HOURLY) || 20), 60 * 60 * 1000);
  const AI_MAX_CONCURRENT = 3;
  let aiInflight = 0;
  const errandCreateLimiter = createRateLimiter(Math.max(1, Number(process.env.ERRAND_IP_HOURLY) || 20), 60 * 60 * 1000);
  const errandLimiter = createRateLimiter(120, 15 * 60 * 1000);

  function runSearch(query) {
    return new Promise((resolve) => {
      const res = {
        statusCode: 200,
        status(c) {
          this.statusCode = c;
          return this;
        },
        json(d) {
          resolve(this.statusCode === 200 ? d : { results: [] });
        }
      };
      try {
        handleSearch({ query }, res);
      } catch (_) {
        resolve({ results: [] });
      }
    });
  }

  // --------------------------------------------------------------------------
  // Homepage numbers: everything is counted from the database, nothing is invented
  // --------------------------------------------------------------------------
  app.get('/api/home', (req, res) => {
    const db = loadDb();
    const shops = db.shops.filter((s) => isShopPubliclyVisible(s) && haversineKm(CENTER.lat, CENTER.lng, s.lat, s.lng) <= MAX_RADIUS_KM);
    const shopIds = new Set(shops.map((s) => s.id));
    const products = db.products.filter((p) => shopIds.has(p.shopId) && p.inStock !== false);
    const categoryShops = {};
    for (const s of shops) categoryShops[s.category] = (categoryShops[s.category] || 0) + 1;
    const sold = new Map();
    for (const o of db.orders || []) {
      if (o.status !== 'COMPLETED' || o.paymentStatus !== 'PAID' || !shopIds.has(o.shopId)) continue;
      const seen = new Set();
      for (const it of o.items || []) {
        const cur = sold.get(it.productId) || { qty: 0, orders: 0 };
        cur.qty += Number(it.quantity) || 0;
        if (!seen.has(it.productId)) cur.orders += 1;
        seen.add(it.productId);
        sold.set(it.productId, cur);
      }
    }
    const MIN_ORDERS = 5;
    const bestSellers = [...sold.entries()]
      .filter(([, v]) => v.orders >= MIN_ORDERS)
      .sort((a, b) => b[1].orders - a[1].orders)
      .slice(0, 6)
      .map(([pid, v]) => {
        const p = db.products.find((x) => x.id === pid);
        const s = p && shops.find((x) => x.id === p.shopId);
        return p && s ? { productId: p.id, name: p.name, price: p.price, unit: p.unit, shopId: s.id, shopName: s.shopName, soldQty: Math.round(v.qty), orders: v.orders } : null;
      })
      .filter(Boolean);
    res.json({
      stats: {
        shops: shops.length,
        products: products.length,
        radiusKm: MAX_RADIUS_KM,
        errandShops: shops.filter((s) => errandSettings(s).enabled).length,
        platformFeeVnd: Math.max(0, Number(process.env.PLATFORM_FEE_VND) || 0)
      },
      categoryShops,
      bestSellers,
      bestSellerMinOrders: MIN_ORDERS
    });
  });

  // --------------------------------------------------------------------------
  // AI chat
  // --------------------------------------------------------------------------
  app.get('/api/chat/status', (req, res) => {
    const cfg = (loadDb().meta || {}).aiConfig || {};
    const active = ai.isActive(cfg);
    const pub = ai.publicConfig(cfg);
    res.json({ mode: active ? 'ai' : pub.fallbackMode === 'HIDE' ? 'hidden' : 'basic' });
  });

  app.post('/api/chat', chatLimiter, async (req, res) => {
    const body = req.body || {};
    const message = String(body.message || '').replace(/[<>]/g, '').trim();
    if (!message) return res.status(400).json({ error: 'Vui lòng nhập câu hỏi.', code: 'CHAT_EMPTY' });
    if (message.length > ai.MAX_MESSAGE) {
      return res.status(400).json({ error: `Câu hỏi tối đa ${ai.MAX_MESSAGE} ký tự.`, code: 'CHAT_TOO_LONG' });
    }
    const lang = ['vi', 'en', 'zh'].includes(body.lang) ? body.lang : 'vi';
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && haversineKm(CENTER.lat, CENTER.lng, lat, lng) <= MAX_RADIUS_KM + 15;
    const loc = hasLoc ? { lat: String(lat), lng: String(lng) } : { lat: String(CENTER.lat), lng: String(CENTER.lng) };

    // Search the database first: the answer may only use these facts
    let keywords = ai.extractKeywords(message);
    let results = [];
    for (let n = keywords.length; n >= 1; n--) {
      const data = await runSearch({ q: keywords.slice(0, n).join(' '), ...loc, radiusKm: String(MAX_RADIUS_KM), sort: 'nearest' });
      results = data.results || [];
      if (results.length) {
        keywords = keywords.slice(0, n);
        break;
      }
    }
    const cards = ai.buildCards(results.slice(0, 6));

    const db = loadDb();
    const cfg = (db.meta || {}).aiConfig || {};
    let mode = 'basic';
    let reply = '';
    let note;
    if (ai.isActive(cfg) && aiInflight < AI_MAX_CONCURRENT && ai.takeQuota(db, ai.publicConfig(cfg).dailyLimit)) {
      const history = Array.isArray(body.history) ? body.history.slice(-ai.MAX_HISTORY) : [];
      const system = ai.systemPrompt(lang, cards, keywords);
      const resv = ai.reserveBudget(db, cfg, ai.estimateTokens(system, message, ...history.map((h) => h && h.content)));
      saveDb(db); // quota counter and budget reservation survive restarts
      if (!resv.ok) {
        note = resv.reason;
      } else {
        aiInflight++;
        let settled;
        try {
          const out = await ai.callProvider(cfg, getAuthSecret(db), system, history, message);
          settled = ai.settleBudget(loadDb(), cfg, resv.id, out.usage, { charge: 'max', status: out.usage ? 'OK' : 'OK_NO_USAGE' });
          if (ai.verifyReply(out.text, cards)) {
            reply = out.text;
            mode = 'ai';
          } else {
            note = 'AI_UNVERIFIED_PRICE';
            console.warn('[ai] reply mentioned a money amount; using database answer');
          }
        } catch (err) {
          settled = ai.settleBudget(loadDb(), cfg, resv.id, err.usage || null, { charge: err.charge || 'max', status: err.message });
          console.warn('[ai] provider call failed:', err.message);
        } finally {
          aiInflight--;
          // write to the current database object: the cache may have been reloaded during the provider call
          const live = loadDb();
          if (settled && settled.crossed.length) {
            recordAuditLog(live, { actor: 'system', action: 'AI_BUDGET_ALERT', detail: `Chi phí AI đã chạm ngưỡng ${settled.crossed.join(', ')}` });
          }
          saveDb(live);
        }
      }
    }
    if (!reply) reply = ai.basicReply(lang, keywords, cards);
    res.json({ mode, reply, cards: cards.slice(0, 5), keywords, ...(note ? { note } : {}) });
  });

  app.get('/api/admin/ai-config', requireAdmin, (req, res) => {
    const cfg = (req.db.meta || {}).aiConfig || {};
    res.json({ config: ai.publicConfig(cfg), usageToday: ai.usageToday(req.db), budget: ai.budgetSummary(req.db, cfg) });
  });

  app.put('/api/admin/ai-config', requireAdmin, (req, res) => {
    const db = req.db;
    db.meta = db.meta || {};
    const r = ai.normalizeConfigInput(req.body || {}, db.meta.aiConfig, getAuthSecret(db));
    if (r.error) return res.status(400).json({ error: r.error, code: 'AI_CONFIG_INVALID' });
    if (r.config.enabled && !ai.isActive(r.config)) {
      return res.status(400).json({ error: 'Cần chọn nhà cung cấp và nhập API key trước khi bật trợ lý AI.', code: 'AI_KEY_REQUIRED' });
    }
    db.meta.aiConfig = r.config;
    // only an explicit "resume" re-arms a budget halted by an over-reservation
    const wasHalted = req.body && req.body.resumeBudget === true ? ai.resumeBudget(db) : false;
    recordAuditLog(db, {
      actor: 'admin',
      action: 'AI_CONFIG_UPDATED',
      detail: `Nhà cung cấp ${r.config.provider || '(trống)'} · model ${r.config.model || 'mặc định'} · ${r.config.enabled ? 'BẬT' : 'TẮT'}${req.body && req.body.apiKey ? ' · đổi API key' : ''}${wasHalted ? ' · mở lại ngân sách AI đã tự ngắt' : ''}`
    });
    saveDb(db);
    flushBroadcasts();
    res.json({ config: ai.publicConfig(r.config) });
  });

  app.post('/api/admin/ai-config/test', requireAdmin, async (req, res) => {
    const db = req.db;
    const cfg = (db.meta || {}).aiConfig || {};
    if (!cfg.encKey || !ai.PROVIDERS[cfg.provider]) return res.status(400).json({ error: 'Chưa có API key.', code: 'AI_KEY_REQUIRED' });
    // the connection test goes through the same money budget as customer questions
    const resv = ai.reserveBudget(db, cfg, ai.estimateTokens('Trả lời đúng một từ: OK', 'ping'));
    if (!resv.ok) {
      return res.status(400).json({ ok: false, error: `Chưa thể gọi AI: ${resv.reason === 'AI_PRICE_UNKNOWN' ? 'nhập giá token của model' : 'ngân sách đã hết hoặc bằng 0'}.`, code: resv.reason });
    }
    saveDb(db);
    try {
      const out = await ai.callProvider(cfg, getAuthSecret(db), 'Trả lời đúng một từ: OK', [], 'ping');
      const live = loadDb();
      ai.settleBudget(live, cfg, resv.id, out.usage, { charge: 'max', status: 'OK', kind: 'test' });
      saveDb(live);
      res.json({ ok: true, sample: out.text.slice(0, 60) });
    } catch (err) {
      const live = loadDb();
      ai.settleBudget(live, cfg, resv.id, err.usage || null, { charge: err.charge || 'max', status: err.message, kind: 'test' });
      saveDb(live);
      res.status(502).json({ ok: false, error: `Kết nối thất bại (${String(err.message).slice(0, 40)}).`, code: 'AI_TEST_FAILED' });
    }
  });

  // --------------------------------------------------------------------------
  // Đi chợ hộ (personal shopping)
  // --------------------------------------------------------------------------
  // Notifications are pushed to live clients only after saveDb() succeeded
  let pendingBroadcasts = [];
  function flushBroadcasts() {
    const list = pendingBroadcasts;
    pendingBroadcasts = [];
    for (const [key, n] of list) broadcastNotification(key, n);
  }
  function notifyShop(db, errand, type, title, message) {
    const n = createNotification(db, { recipientType: 'SHOP', recipientId: errand.shopId, orderId: errand.id, orderCode: errand.code, type, title, message });
    pendingBroadcasts.push([`SHOP:${errand.shopId}`, n]);
  }
  function notifyCustomer(db, errand, type, title, message) {
    const n = createNotification(db, { recipientType: 'CUSTOMER', recipientId: errand.code, orderId: errand.id, orderCode: errand.code, type, title, message });
    pendingBroadcasts.push([`CUSTOMER:${errand.code}`, n]);
  }
  function pushHistory(errand, status, note, by) {
    errand.history = errand.history || [];
    errand.history.push({ status, note: clean(note, 200), by, at: new Date().toISOString() });
    errand.status = status;
    errand.updatedAt = new Date().toISOString();
  }
  function findErrand(db, code) {
    const k = String(code || '').trim().toUpperCase();
    return (db.errands || []).find((e) => e.code === k) || null;
  }
  function customerAuth(req, errand) {
    return errand && safeEqual(req.headers['x-tracking-token'] || (req.body && req.body.trackingToken), errand.trackingToken);
  }

  app.get('/api/errand-shops', (req, res) => {
    const db = loadDb();
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const ok = Number.isFinite(lat) && Number.isFinite(lng);
    const shops = db.shops
      .filter((s) => isShopPubliclyVisible(s) && errandSettings(s).enabled)
      .map((s) => {
        const st = errandSettings(s);
        const dist = ok ? haversineKm(lat, lng, s.lat, s.lng) : haversineKm(CENTER.lat, CENTER.lng, s.lat, s.lng);
        const ship = computeShipping(s, dist);
        return {
          id: s.id,
          shopName: s.shopName,
          category: s.category,
          address: s.address,
          distanceKm: roundKm(dist),
          canDeliver: Boolean(ship.canDeliverToCustomer),
          estimatedShipFee: ship.estimatedShipFee,
          serviceFee: st.serviceFee,
          leadMinutes: st.leadMinutes,
          maxGoodsValue: st.maxGoodsValue,
          note: st.note,
          markets: st.markets
        };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
    res.json({ shops });
  });

  app.get('/api/shops/me/errand-settings', requireMemberShop, (req, res) => {
    res.json({ settings: errandSettings(req.shop) });
  });

  app.put('/api/shops/me/errand-settings', requireMemberShop, (req, res) => {
    const db = req.db;
    const shop = db.shops.find((s) => s.id === req.shop.id);
    const b = req.body || {};
    const next = { ...errandSettings(shop) };
    if (b.enabled !== undefined) next.enabled = Boolean(b.enabled);
    for (const k of ['serviceFee', 'maxGoodsValue', 'newCustomerMaxValue', 'unverifiedMaxValue']) {
      if (b[k] !== undefined) {
        const v = money(b[k], 50000000);
        if (v === null) return res.status(400).json({ error: `Giá trị ${k} không hợp lệ.`, code: 'INVALID_ERRAND_SETTINGS' });
        if (k === 'unverifiedMaxValue' && v > UNVERIFIED_CEILING) {
          return res.status(400).json({ error: `Hạn mức khi khách chưa xác minh OTP tối đa ${UNVERIFIED_CEILING.toLocaleString('vi-VN')}đ.`, code: 'INVALID_ERRAND_SETTINGS' });
        }
        next[k] = v;
      }
    }
    if (next.serviceFee > 500000) return res.status(400).json({ error: 'Phí mua hộ tối đa 500.000đ.', code: 'INVALID_ERRAND_SETTINGS' });
    if (b.leadMinutes !== undefined) next.leadMinutes = Math.min(1440, Math.max(30, Math.round(Number(b.leadMinutes) || 120)));
    if (b.note !== undefined) next.note = clean(b.note, 300);
    if (b.markets !== undefined) next.markets = clean(b.markets, 200);
    shop.errand = next;
    saveDb(db);
    flushBroadcasts();
    res.json({ settings: next });
  });

  app.post('/api/errands', errandCreateLimiter, (req, res) => {
    const db = loadDb();
    const b = req.body || {};
    const shop = db.shops.find((s) => s.id === b.shopId && isShopPubliclyVisible(s));
    if (!shop || !errandSettings(shop).enabled) {
      return res.status(404).json({ error: 'Cửa hàng không nhận dịch vụ Đi chợ hộ.', code: 'ERRAND_SHOP_UNAVAILABLE' });
    }
    const st = errandSettings(shop);
    const customerName = clean(b.customerName, 80);
    const customerPhone = normalizePhone(b.customerPhone);
    // The key is a client-generated secret that is never returned by any API; replay only works shortly after creation
    const idempotencyKey = clean(b.idempotencyKey, 80);
    if (idempotencyKey && idempotencyKey.length < 16) {
      return res.status(400).json({ error: 'Mã chống gửi trùng không hợp lệ.', code: 'ERRAND_IDEMPOTENCY_INVALID' });
    }
    if (idempotencyKey) {
      const keyHash = crypto.createHash('sha256').update(idempotencyKey).digest('hex');
      const dup = (db.errands || []).find((e) => e.idempotencyKeyHash === keyHash);
      if (dup) {
        const fresh = Date.now() - new Date(dup.createdAt).getTime() < 10 * 60 * 1000;
        if (!fresh || dup.customerPhone !== customerPhone) {
          return res.status(409).json({ error: 'Yêu cầu này đã được gửi trước đó.', code: 'ERRAND_DUPLICATE' });
        }
        return res.status(200).json({ errand: publicErrand(dup), trackingToken: dup.trackingToken, duplicate: true });
      }
    }
    const address = clean(b.address, 250);
    if (!customerName || !PHONE_RE.test(customerPhone) || !address) {
      return res.status(400).json({ error: 'Vui lòng nhập họ tên, SĐT (10 số) và địa chỉ nhận hàng.', code: 'ERRAND_CONTACT_REQUIRED' });
    }
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || b.lat === '' || b.lng === '' || b.lat == null || b.lng == null) {
      return res.status(400).json({ error: 'Vui lòng ghim vị trí nhận hàng trên bản đồ.', code: 'CUSTOMER_LOCATION_REQUIRED' });
    }
    const dist = haversineKm(lat, lng, shop.lat, shop.lng);
    const ship = computeShipping(shop, dist);
    if (!ship.canDeliverToCustomer) {
      return res.status(400).json({ error: 'Vị trí nhận hàng nằm ngoài bán kính giao của cửa hàng.', code: 'OUT_OF_DELIVERY_RADIUS' });
    }
    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (!rawItems.length || rawItems.length > 30) {
      return res.status(400).json({ error: 'Danh sách cần từ 1 đến 30 món.', code: 'ERRAND_ITEMS_INVALID' });
    }
    const items = [];
    for (const it of rawItems) {
      const name = clean(it && it.name, 100);
      const quantity = Number(it && it.quantity);
      if (!name || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1000) {
        return res.status(400).json({ error: 'Mỗi món cần có tên và số lượng hợp lệ.', code: 'ERRAND_ITEMS_INVALID' });
      }
      if (RESTRICTED_RE.test(fold(`${name} ${it.note || ''}`))) {
        return res.status(400).json({
          error: `"${name}" thuộc nhóm không nhận mua hộ (thuốc kê đơn, vàng bạc, đồ điện tử giá trị cao, hàng cấm...).`,
          code: 'ERRAND_RESTRICTED_ITEM'
        });
      }
      const maxPrice = it.maxPrice === undefined || it.maxPrice === '' || it.maxPrice === null ? null : money(it.maxPrice, 50000000);
      items.push({ name, quantity: Math.round(quantity * 100) / 100, unit: clean(it.unit, 20), note: clean(it.note, 200), maxPrice });
    }
    const budget = b.budget === undefined || b.budget === '' || b.budget === null ? null : money(b.budget, 50000000);
    // "returning customer" = an earlier errand that was OTP-verified, completed and paid
    const hadCompleted = (db.errands || []).some(
      (e) => e.shopId === shop.id && e.customerPhone === customerPhone && e.status === 'COMPLETED' && e.paymentStatus === 'PAID' && e.phoneVerified === true
    );
    // the higher "returning customer" cap needs proof that the requester owns this phone (OTP session)
    const phoneVerified = otp.sessionValid(db, req.get('x-phone-token'), customerPhone, getAuthSecret(db));
    const returning = hadCompleted && phoneVerified;
    const cap = returning
      ? st.maxGoodsValue
      : phoneVerified
        ? Math.min(st.maxGoodsValue, st.newCustomerMaxValue)
        : Math.min(st.maxGoodsValue, st.newCustomerMaxValue, st.unverifiedMaxValue);
    if (budget !== null && budget > cap) {
      return res.status(400).json({
        error: `Ngân sách tối đa cho đơn mua hộ tại shop này là ${cap.toLocaleString('vi-VN')}đ${phoneVerified ? '' : ' (xác minh số điện thoại bằng OTP để được hạn mức cao hơn)'}.`,
        code: 'ERRAND_BUDGET_LIMIT',
        otpRequired: !phoneVerified && cap < Math.min(st.maxGoodsValue, st.newCustomerMaxValue)
      });
    }
    // requests made without OTP cannot block the real phone owner: a verified owner only counts verified requests
    const open = (db.errands || []).filter(
      (e) => e.customerPhone === customerPhone && OPEN_STATUSES.includes(e.status) && !quoteExpired(e) && (!phoneVerified || e.phoneVerified === true)
    ).length;
    if (open >= 2) {
      return res.status(429).json({ error: 'Bạn đang có 2 yêu cầu mua hộ chưa hoàn tất; vui lòng chờ xong rồi gửi thêm.', code: 'ERRAND_OPEN_LIMIT' });
    }
    let deliverAt = new Date(Date.now() + st.leadMinutes * 60000).toISOString();
    if (b.deliverAt) {
      const d = new Date(b.deliverAt);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'Thời gian nhận hàng không hợp lệ.', code: 'ERRAND_TIME_INVALID' });
      if (d.getTime() < Date.now() + st.leadMinutes * 60000 - 60000) {
        return res.status(400).json({ error: `Vui lòng đặt trước ít nhất ${st.leadMinutes} phút.`, code: 'ERRAND_TIME_TOO_SOON' });
      }
      if (d.getTime() > Date.now() + 7 * 86400000) return res.status(400).json({ error: 'Chỉ nhận đặt trước tối đa 7 ngày.', code: 'ERRAND_TIME_INVALID' });
      deliverAt = d.toISOString();
    }
    const paymentMethod = b.paymentMethod === 'TRANSFER_ON_DELIVERY' ? 'TRANSFER_ON_DELIVERY' : 'CASH_COD';
    db.errands = Array.isArray(db.errands) ? db.errands : [];
    let code;
    do {
      code = `CH${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    } while (db.errands.some((e) => e.code === code));
    const now = new Date().toISOString();
    const errand = {
      id: generateId('chh'),
      code,
      trackingToken: crypto.randomBytes(24).toString('hex'),
      shopId: shop.id,
      shopName: shop.shopName,
      customerName,
      customerPhone,
      address,
      lat,
      lng,
      distanceKm: roundKm(dist),
      receiveNote: clean(b.receiveNote, 300),
      deliverAt,
      budget,
      goodsCap: cap,
      phoneVerified,
      returningCustomer: returning,
      idempotencyKeyHash: idempotencyKey ? crypto.createHash('sha256').update(idempotencyKey).digest('hex') : null,
      items,
      paymentMethod,
      paymentStatus: 'UNPAID',
      serviceFee: st.serviceFee,
      shippingFee: Number(ship.estimatedShipFee) || 0,
      status: 'REQUESTED',
      history: [{ status: 'REQUESTED', note: 'Khách gửi danh sách mua hộ', by: 'customer', at: now }],
      createdAt: now,
      updatedAt: now
    };
    db.errands.push(errand);
    notifyShop(db, errand, 'ERRAND_NEW', `Yêu cầu Đi chợ hộ #${code}`, `${customerName} nhờ mua ${items.length} món${budget ? `, ngân sách ${budget.toLocaleString('vi-VN')}đ` : ''}. Vui lòng gửi báo giá.`);
    saveDb(db);
    flushBroadcasts();
    res.status(201).json({ errand: publicErrand(errand), trackingToken: errand.trackingToken });
  });

  app.get('/api/errands/:code', errandLimiter, (req, res) => {
    const db = loadDb();
    const e = findErrand(db, req.params.code);
    if (!e || !customerAuth(req, e)) return res.status(403).json({ error: 'Không có quyền xem yêu cầu này.', code: 'TRACKING_AUTH_REQUIRED' });
    res.json({ errand: publicErrand(e) });
  });

  app.post('/api/errands/:code/accept', errandLimiter, (req, res) => {
    const db = loadDb();
    const e = findErrand(db, req.params.code);
    if (!e || !customerAuth(req, e)) return res.status(403).json({ error: 'Không có quyền.', code: 'TRACKING_AUTH_REQUIRED' });
    if (e.paymentStatus === 'REFUNDED') return res.status(400).json({ error: 'Đơn đã hoàn tiền toàn bộ: chỉ còn hủy đơn.', code: 'ORDER_REFUNDED' });
    if (e.dispute && e.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại: tạm khóa đổi trạng thái/thanh toán tới khi Admin xử lý.', code: 'DISPUTE_OPEN' });
    if (e.status !== 'QUOTED') return res.status(400).json({ error: 'Chỉ xác nhận được khi shop đã gửi báo giá.', code: 'ERRAND_NOT_QUOTED' });
    if (quoteExpired(e)) {
      return res.status(409).json({ error: 'Báo giá đã quá 48 giờ, vui lòng nhờ shop báo giá lại.', code: 'ERRAND_QUOTE_EXPIRED' });
    }
    if (Number(req.body && req.body.quoteVersion) !== Number(e.quoteVersion)) {
      return res.status(409).json({ error: 'Báo giá vừa được shop cập nhật, vui lòng xem lại.', code: 'ERRAND_QUOTE_CHANGED' });
    }
    // legacy requests without a stored cap fall back to the unverified cap
    const capNow = e.goodsCap != null ? Number(e.goodsCap) : errandSettings((db.shops || []).find((s) => s.id === e.shopId) || {}).unverifiedMaxValue;
    if (totals(e).quotedGoods > capNow) {
      return res.status(400).json({ error: `Báo giá vượt hạn mức tiền hàng ${capNow.toLocaleString('vi-VN')}đ của dịch vụ.`, code: 'ERRAND_QUOTE_OVER_LIMIT' });
    }
    e.acceptedQuote = {
      version: e.quoteVersion,
      ...totals(e),
      lines: e.items.map((it) => (it.available === false ? 0 : Math.round((Number(it.quotedUnitPrice) || 0) * (Number(it.quantity) || 0)))),
      at: new Date().toISOString()
    };
    pushHistory(e, 'ACCEPTED', `Khách đồng ý báo giá ${totals(e).quotedTotal.toLocaleString('vi-VN')}đ`, 'customer');
    notifyShop(db, e, 'ERRAND_ACCEPTED', `Khách đã chốt báo giá #${e.code}`, 'Bạn có thể đi mua hàng. Nhớ chụp hóa đơn/giá thực tế.');
    saveDb(db);
    flushBroadcasts();
    res.json({ errand: publicErrand(e) });
  });

  app.post('/api/errands/:code/cancel', errandLimiter, (req, res) => {
    const db = loadDb();
    const e = findErrand(db, req.params.code);
    if (!e || !customerAuth(req, e)) return res.status(403).json({ error: 'Không có quyền.', code: 'TRACKING_AUTH_REQUIRED' });
    if (e.dispute && e.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại: tạm khóa đổi trạng thái/thanh toán tới khi Admin xử lý.', code: 'DISPUTE_OPEN' });
    if (!['REQUESTED', 'QUOTED'].includes(e.status)) {
      return res.status(400).json({ error: 'Shop đã bắt đầu xử lý, vui lòng gọi shop để hủy.', code: 'ERRAND_CANNOT_CANCEL' });
    }
    pushHistory(e, 'CANCELLED', clean(req.body && req.body.reason, 200) || 'Khách hủy yêu cầu', 'customer');
    notifyShop(db, e, 'ERRAND_CANCELLED', `Khách hủy yêu cầu #${e.code}`, e.history[e.history.length - 1].note);
    saveDb(db);
    flushBroadcasts();
    res.json({ errand: publicErrand(e) });
  });

  app.get('/api/shops/me/errands', requireMemberShop, (req, res) => {
    const list = (req.db.errands || [])
      .filter((e) => e.shopId === req.shop.id)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 100)
      .map((e) => publicErrand(e, { forShop: true }));
    res.json({ errands: list, settings: errandSettings(req.shop) });
  });

  function shopErrand(req, res) {
    const e = (req.db.errands || []).find((x) => x.id === req.params.id && x.shopId === req.shop.id);
    if (!e) {
      res.status(404).json({ error: 'Không tìm thấy yêu cầu mua hộ.' });
      return null;
    }
    // an open dispute freezes every shop-side change of the request
    if (req.method !== 'GET' && e.dispute && e.dispute.status === 'OPEN') {
      res.status(409).json({ error: 'Đơn đang có khiếu nại: tạm khóa đổi trạng thái/thanh toán tới khi Admin xử lý.', code: 'DISPUTE_OPEN' });
      return null;
    }
    return e;
  }

  // Quote (also used to re-quote while buying when real prices exceed the accepted quote)
  app.patch('/api/shops/me/errands/:id/quote', requireMemberShop, (req, res) => {
    const db = req.db;
    const e = shopErrand(req, res);
    if (!e) return;
    if (e.paymentStatus === 'REFUNDED') return res.status(400).json({ error: 'Đơn đã hoàn tiền toàn bộ: chỉ còn hủy đơn.', code: 'ORDER_REFUNDED' });
    if (!['REQUESTED', 'QUOTED', 'BUYING'].includes(e.status)) {
      return res.status(400).json({ error: `Không thể báo giá ở trạng thái ${e.status}.`, code: 'ERRAND_INVALID_STATE' });
    }
    if (e.dispute && e.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại, không sửa báo giá cho tới khi Admin xử lý.', code: 'DISPUTE_OPEN' });
    const b = req.body || {};
    const lines = Array.isArray(b.lines) ? b.lines : [];
    if (lines.length !== e.items.length) return res.status(400).json({ error: 'Báo giá phải có đủ từng món.', code: 'ERRAND_QUOTE_INVALID' });
    const nextItems = e.items.map((it, i) => {
      const l = lines[i] || {};
      const available = l.available !== false;
      const price = available ? money(l.unitPrice, 50000000) : 0;
      return { ...it, available, quotedUnitPrice: price, substitute: clean(l.substitute, 120), shopLineNote: clean(l.note, 150) };
    });
    if (nextItems.some((it) => it.available && (it.quotedUnitPrice === null || it.quotedUnitPrice <= 0))) {
      return res.status(400).json({ error: 'Vui lòng nhập đơn giá cho mọi món còn mua được.', code: 'ERRAND_QUOTE_INVALID' });
    }
    if (!nextItems.some((it) => it.available)) {
      return res.status(400).json({ error: 'Không có món nào mua được, vui lòng từ chối yêu cầu thay vì báo giá.', code: 'ERRAND_QUOTE_INVALID' });
    }
    const badSub = nextItems.find((it) => it.substitute && RESTRICTED_RE.test(fold(it.substitute)));
    if (badSub) return res.status(400).json({ error: `Món thay thế "${badSub.substitute}" thuộc nhóm không nhận mua hộ.`, code: 'ERRAND_RESTRICTED_ITEM' });
    const quotedGoods = nextItems.reduce((sum, it) => sum + (it.available ? it.quotedUnitPrice * it.quantity : 0), 0);
    const cap = e.goodsCap != null ? Number(e.goodsCap) : errandSettings(req.shop).unverifiedMaxValue;
    if (quotedGoods > cap) {
      return res.status(400).json({ error: `Tiền hàng báo giá ${Math.round(quotedGoods).toLocaleString('vi-VN')}đ vượt hạn mức ${cap.toLocaleString('vi-VN')}đ cho đơn này.`, code: 'ERRAND_QUOTE_OVER_LIMIT' });
    }
    const serviceFee = b.serviceFee !== undefined ? money(b.serviceFee, 500000) : e.serviceFee;
    const shippingFee = b.shippingFee !== undefined ? money(b.shippingFee, 500000) : e.shippingFee;
    if (serviceFee === null || shippingFee === null) return res.status(400).json({ error: 'Phí mua hộ / phí giao không hợp lệ.', code: 'ERRAND_QUOTE_INVALID' });
    if (e.phoneVerified !== true) {
      // total open exposure of this shop to unverified phones (many numbers, one shop)
      const exposureMax = Math.min(10000000, Number(process.env.ERRAND_SHOP_UNVERIFIED_OPEN_MAX) || 3000000);
      const openOthers = (db.errands || [])
        .filter((x) => x.shopId === e.shopId && x.id !== e.id && x.phoneVerified !== true && ['QUOTED', 'ACCEPTED', 'BUYING', 'DELIVERING'].includes(x.status))
        // an expired quote no longer counts against the shop's exposure
        .filter((x) => !quoteExpired(x))
        .reduce((sum, x) => sum + (Number(totals(x).quotedTotal) || 0), 0);
      if (openOthers + quotedGoods + serviceFee + shippingFee > exposureMax) {
        return res.status(400).json({ error: `Tổng giá trị đơn mua hộ đang mở của khách chưa xác minh OTP vượt ${exposureMax.toLocaleString('vi-VN')}đ. Hoàn tất bớt đơn hoặc đề nghị khách xác minh OTP.`, code: 'ERRAND_SHOP_EXPOSURE' });
      }
    }
    if (e.phoneVerified !== true && serviceFee + shippingFee > UNVERIFIED_FEES_MAX) {
      return res.status(400).json({ error: `Khách chưa xác minh OTP: tổng phí mua hộ + phí giao tối đa ${UNVERIFIED_FEES_MAX.toLocaleString('vi-VN')}đ.`, code: 'ERRAND_FEES_OVER_LIMIT' });
    }
    e.items = nextItems;
    e.serviceFee = serviceFee;
    e.shippingFee = shippingFee;
    e.shopNote = clean(b.shopNote, 300);
    e.quoteVersion = (Number(e.quoteVersion) || 0) + 1;
    e.quotedAt = new Date().toISOString();
    e.items.forEach((it) => {
      it.overMaxPrice = Boolean(it.available && it.maxPrice && it.quotedUnitPrice > it.maxPrice);
    });
    const t = totals(e);
    e.overBudget = Boolean(e.budget && t.quotedGoods > e.budget);
    const requote = e.status === 'BUYING';
    if (requote) {
      // an adjusted quote invalidates any receipt recorded against the previous one
      delete e.receipt;
      delete e.receiptImage;
      e.items.forEach((it) => delete it.actualAmount);
      delete e.acceptedQuote;
    }
    pushHistory(e, 'QUOTED', requote ? 'Shop gửi báo giá điều chỉnh theo giá thực tế' : 'Shop gửi báo giá', 'shop');
    notifyCustomer(
      db,
      e,
      'ERRAND_QUOTED',
      `${requote ? 'Báo giá điều chỉnh' : 'Báo giá'} đơn mua hộ #${e.code}`,
      `Tổng dự kiến ${t.quotedTotal.toLocaleString('vi-VN')}đ (tiền hàng ${t.quotedGoods.toLocaleString('vi-VN')}đ + phí mua hộ + phí giao). Vui lòng xác nhận.`
    );
    saveDb(db);
    flushBroadcasts();
    res.json({ errand: publicErrand(e, { forShop: true }) });
  });

  // Receipt with real prices; must not exceed the accepted quote without a new customer approval
  app.patch('/api/shops/me/errands/:id/receipt', requireMemberShop, async (req, res) => {
    const db = req.db;
    const e = shopErrand(req, res);
    if (!e) return;
    if (e.paymentStatus === 'REFUNDED') return res.status(400).json({ error: 'Đơn đã hoàn tiền toàn bộ: chỉ còn hủy đơn.', code: 'ORDER_REFUNDED' });
    if (e.status !== 'BUYING') return res.status(400).json({ error: 'Chỉ nhập hóa đơn khi đang đi mua hàng.', code: 'ERRAND_INVALID_STATE' });
    const b = req.body || {};
    const amounts = Array.isArray(b.actualAmounts) ? b.actualAmounts : [];
    if (amounts.length !== e.items.length) return res.status(400).json({ error: 'Nhập số tiền thực tế cho từng món.', code: 'ERRAND_RECEIPT_INVALID' });
    const parsed = amounts.map((a, i) => (e.items[i].available === false ? 0 : money(a, 50000000)));
    if (parsed.some((a) => a === null)) return res.status(400).json({ error: 'Số tiền thực tế không hợp lệ.', code: 'ERRAND_RECEIPT_INVALID' });
    const actualGoods = parsed.reduce((s, a) => s + a, 0);
    const versionBefore = e.quoteVersion;
    // everything the receipt depends on; any change while the photo is processed rejects it
    const sig = (x) => JSON.stringify([x.status, x.quoteVersion, Number(x.refundedAmount) || 0, x.paymentStatus || '', x.dispute ? x.dispute.status : '', x.items, x.acceptedQuote || null, x.serviceFee, x.shippingFee]);
    const sigBefore = sig(e);
    const tvBefore = Number(req.shop.tokenVersion) || 0;
    if (e.dispute && e.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại, chờ Admin xử lý.', code: 'DISPUTE_OPEN' });
    const accepted = e.acceptedQuote || totals(e);
    const lineCaps = accepted.lines || e.items.map((it) => (it.available === false ? 0 : (Number(it.quotedUnitPrice) || 0) * (Number(it.quantity) || 0)));
    const overLine = parsed.findIndex((a, i) => a > lineCaps[i]);
    if (overLine >= 0) {
      return res.status(400).json({
        error: `"${e.items[overLine].name}": tiền thực tế ${parsed[overLine].toLocaleString('vi-VN')}đ vượt giá khách đã chốt (${lineCaps[overLine].toLocaleString('vi-VN')}đ). Gửi báo giá điều chỉnh để khách đồng ý trước.`,
        code: 'ERRAND_RECEIPT_OVER_QUOTE'
      });
    }
    if (actualGoods > accepted.quotedGoods) {
      return res.status(400).json({
        error: `Tiền hàng thực tế ${actualGoods.toLocaleString('vi-VN')}đ vượt báo giá khách đã chốt (${accepted.quotedGoods.toLocaleString('vi-VN')}đ). Gửi báo giá điều chỉnh để khách đồng ý trước.`,
        code: 'ERRAND_RECEIPT_OVER_QUOTE'
      });
    }
    let receiptImage = null;
    let receiptHash = null;
    let target = e;
    let targetDb = db;
    // new amounts always come with a new photo: an old receipt image never backs different figures
    if (!b.receiptImage) {
      return res.status(400).json({ error: 'Chụp lại ảnh hóa đơn mỗi khi nhập/sửa số tiền thực tế.', code: 'ERRAND_RECEIPT_IMAGE_REQUIRED' });
    }
    if (b.receiptImage) {
      const img = String(b.receiptImage);
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > 7000000) {
        return res.status(400).json({ error: 'Ảnh hóa đơn phải là JPG/PNG/WebP, tối đa 5 MB.', code: 'ERRAND_RECEIPT_IMAGE_INVALID' });
      }
      const raw = Buffer.from(img.slice(img.indexOf(',') + 1), 'base64');
      if (!validImage(raw)) {
        return res.status(400).json({ error: 'Ảnh hóa đơn không đúng định dạng JPG/PNG/WebP.', code: 'ERRAND_RECEIPT_IMAGE_INVALID' });
      }
      if (receiptJobs >= RECEIPT_MAX_CONCURRENT) {
        return res.status(503).json({ error: 'Máy chủ đang xử lý ảnh khác, vui lòng thử lại sau vài giây.', code: 'ERRAND_IMAGE_BUSY' });
      }
      receiptHash = crypto.createHash('sha256').update(raw).digest('hex');
      // the same photo can back only one set of figures on one request
      if ((db.errands || []).some((x) => (x.receiptHashes || []).includes(receiptHash))) {
        return res.status(409).json({ error: 'Ảnh hóa đơn này đã được dùng rồi. Chụp ảnh hóa đơn mới.', code: 'ERRAND_RECEIPT_REUSED' });
      }
      receiptJobs++;
      try {
        receiptImage = await reencodeReceipt(raw);
        if (receiptHook && process.env.NODE_ENV === 'test') await receiptHook(e.id);
      } catch (err) {
        return res.status(400).json({ error: 'Không đọc được ảnh hóa đơn, vui lòng chụp lại.', code: 'ERRAND_RECEIPT_IMAGE_INVALID' });
      } finally {
        receiptJobs--;
      }
      // the errand may have changed (or the cache been reloaded) while the image was decoded:
      // re-read it from the current database and compare with the version captured before the await
      targetDb = loadDb();
      target = (targetDb.errands || []).find((x) => x.id === e.id && x.shopId === req.shop.id);
      if (target && target.paymentStatus === 'REFUNDED') {
        return res.status(409).json({ error: 'Đơn vừa được hoàn tiền toàn bộ: không ghi hóa đơn nữa.', code: 'ORDER_REFUNDED' });
      }
      if (!target || target.status !== 'BUYING' || target.quoteVersion !== versionBefore || sig(target) !== sigBefore) {
        return res.status(409).json({ error: 'Đơn đã thay đổi, vui lòng tải lại.', code: 'ERRAND_CHANGED' });
      }
      // the shop may have been suspended by Admin while the photo was processed
      const liveShop = (targetDb.shops || []).find((s) => s.id === req.shop.id);
      if (!liveShop || liveShop.active === false || ['suspended', 'rejected'].includes(liveShop.verificationStatus)) {
        return res.status(403).json({ error: 'Cửa hàng đang bị tạm khóa, không thể cập nhật đơn.', code: 'SHOP_SUSPENDED' });
      }
      if (target.dispute && target.dispute.status === 'OPEN') {
        return res.status(409).json({ error: 'Đơn đang có khiếu nại, chờ Admin xử lý.', code: 'DISPUTE_OPEN' });
      }
      if ((Number(liveShop.tokenVersion) || 0) !== tvBefore) {
        return res.status(401).json({ error: 'Phiên đăng nhập đã bị thu hồi (mật khẩu vừa đổi). Vui lòng đăng nhập lại.', code: 'TOKEN_REVOKED' });
      }
      // a parallel upload of the same photo may have been saved while this one was decoded
      if ((targetDb.errands || []).some((x) => (x.receiptHashes || []).includes(receiptHash))) {
        return res.status(409).json({ error: 'Ảnh hóa đơn này đã được dùng rồi. Chụp ảnh hóa đơn mới.', code: 'ERRAND_RECEIPT_REUSED' });
      }
    }
    target.items.forEach((it, i) => {
      it.actualAmount = parsed[i];
    });
    target.receipt = { note: clean(b.note, 300), at: new Date().toISOString() };
    if (receiptImage) target.receiptImage = receiptImage;
    if (receiptHash) target.receiptHashes = [...(target.receiptHashes || []), receiptHash];
    target.updatedAt = new Date().toISOString();
    saveDb(targetDb);
    flushBroadcasts();
    res.json({ errand: publicErrand(target, { forShop: true }) });
  });

  app.patch('/api/shops/me/errands/:id/status', requireMemberShop, (req, res) => {
    const db = req.db;
    const e = shopErrand(req, res);
    if (!e) return;
    const next = String((req.body && req.body.status) || '').toUpperCase();
    // fully refunded: nothing left but cancelling (also while delivering)
    const refundedClose = e.paymentStatus === 'REFUNDED' && next === 'CANCELLED' && !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(e.status);
    if (e.paymentStatus === 'REFUNDED' && ERRAND_STATUSES.includes(next) && next !== 'CANCELLED') {
      return res.status(400).json({ error: 'Đơn đã hoàn tiền toàn bộ: chỉ còn hủy đơn.', code: 'ORDER_REFUNDED' });
    }
    if (!ERRAND_STATUSES.includes(next) || (!refundedClose && !(ERRAND_FLOW[e.status] || []).includes(next))) {
      return res.status(400).json({ error: `Không thể chuyển từ ${e.status} sang ${next}.`, code: 'INVALID_STATE_TRANSITION' });
    }
    if (next === 'DELIVERING' && (!e.receipt || !e.receiptImage)) {
      return res.status(400).json({ error: 'Nhập giá thực tế và ảnh hóa đơn trước khi giao hàng.', code: 'ERRAND_RECEIPT_REQUIRED' });
    }
    if (next === 'COMPLETED' && e.dispute && e.dispute.status === 'OPEN') {
      return res.status(409).json({ error: 'Đơn đang có khiếu nại của khách, chờ Admin xử lý trước khi hoàn tất.', code: 'DISPUTE_OPEN' });
    }
    if (next === 'COMPLETED') {
      if (!(req.body && req.body.paymentReceived === true)) {
        return res.status(400).json({ error: 'Xác nhận đã nhận đủ tiền của khách trước khi hoàn tất.', code: 'ERRAND_PAYMENT_CONFIRM_REQUIRED' });
      }
      const t = totals(e);
      const due = t.actualTotal != null ? t.actualTotal : t.quotedTotal;
      const gate = require('./utils/recon').payGate(db, e, due, req.body);
      if (gate.error) return res.status(gate.status).json(gate.error);
      require('./utils/recon').applyShopReceipts(e, due, gate.receipts);
      e.paymentStatus = 'PAID';
      e.paidAt = new Date().toISOString();
    }
    const reason = clean(req.body && req.body.reason, 200);
    if ((next === 'CANCELLED' || next === 'REJECTED') && !reason) {
      return res.status(400).json({ error: 'Vui lòng nhập lý do để khách nắm.', code: 'ERRAND_REASON_REQUIRED' });
    }
    const labels = { BUYING: 'Shop đang đi mua hàng', DELIVERING: 'Shop đang giao hàng', COMPLETED: 'Đã giao, hoàn tất', CANCELLED: 'Shop hủy yêu cầu', REJECTED: 'Shop từ chối yêu cầu' };
    pushHistory(e, next, reason || labels[next], 'shop');
    const t = totals(e);
    notifyCustomer(
      db,
      e,
      `ERRAND_${next}`,
      `Đơn mua hộ #${e.code}: ${labels[next]}`,
      next === 'DELIVERING' ? `Tổng thanh toán theo hóa đơn: ${(t.actualTotal || 0).toLocaleString('vi-VN')}đ.` : reason || labels[next]
    );
    saveDb(db);
    flushBroadcasts();
    res.json({ errand: publicErrand(e, { forShop: true }) });
  });

  app.get('/api/shops/me/errands/:id/receipt-image', requireMemberShop, (req, res) => {
    const e = shopErrand(req, res);
    if (!e) return;
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.json({ receiptImage: e.receiptImage || null });
  });

  app.get('/api/errands/:code/notifications', errandLimiter, (req, res) => {
    const db = loadDb();
    const e = findErrand(db, req.params.code);
    if (!e || !customerAuth(req, e)) return res.status(403).json({ error: 'Không có quyền.', code: 'TRACKING_AUTH_REQUIRED' });
    const list = (db.notifications || [])
      .filter((n) => n.recipientType === 'CUSTOMER' && n.recipientId === e.code)
      .sort((a, b) => (Number(b.seq) || 0) - (Number(a.seq) || 0))
      .slice(0, 30);
    res.json({ status: e.status, notifications: list });
  });

  app.get('/api/errands/:code/receipt-image', errandLimiter, (req, res) => {
    const db = loadDb();
    const e = findErrand(db, req.params.code);
    if (!e || !customerAuth(req, e)) return res.status(403).json({ error: 'Không có quyền.', code: 'TRACKING_AUTH_REQUIRED' });
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.json({ receiptImage: e.receiptImage || null });
  });
};

module.exports.reencodeReceipt = reencodeReceipt;
// tests only: runs while the receipt image is being processed, to reproduce races deterministically
module.exports.setReceiptHook = (fn) => {
  if (process.env.NODE_ENV !== 'test') throw new Error('setReceiptHook is for tests only');
  receiptHook = fn || null;
};
module.exports.totals = totals;
