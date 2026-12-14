'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');

const {
  CENTER,
  ADMIN_UNITS_50KM,
  MAX_RADIUS_KM,
  RADIUS_FILTERS,
  VERIFICATION_STATUSES,
  isDevMode,
  ADMIN_CREDENTIALS,
  getAdminCredentials,
  CATEGORIES,
  BANKS,
  PAYMENT_METHODS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  QUICK_SUGGESTIONS,
  findCategory
} = require('./config');

const {
  loadCatalogTemplates,
  buildUnitOptionsFromTemplate
} = require('./utils/catalog');

const {
  haversineKm,
  roundKm,
  isValidLatLng,
  validateWithinCoverage,
  computeShipping,
  buildGoogleMapsUrl,
  buildGoogleDirectionsUrl
} = require('./utils/geo');

const {
  normalizeVi,
  tokenizeQuery,
  buildShopSearchText,
  matchesAllTokens,
  scoreProductMatch
} = require('./utils/text');

const {
  hashPassword,
  verifyPassword,
  createToken,
  verifyToken,
  extractBearerToken,
  normalizePhone
} = require('./utils/auth');

const { buildVietQr, withAmount: qrWithAmount } = require('./utils/vietqr');

const {
  loadDb,
  saveDb,
  getAuthSecret,
  generateId,
  generateOrderCode,
  normalizeProductInput,
  normalizeBankFields,
  parseBool,
  isShopPubliclyVisible,
  formatShopPublic
} = require('./store');

const promo = require('./promo');
const otp = require('./otp');
const routing = require('./routing');
const directory = require('./directory');

const app = express();
// behind nginx/Cloudflare set TRUST_PROXY (e.g. 1) so rate limits see the real client IP, not the proxy
app.set('trust proxy', require('./ops').parseTrustProxy(process.env.TRUST_PROXY));
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

app.use(cors());
// receipt photos (up to ~5 MB) are only accepted on the personal-shopping receipt route
app.use(/^\/api\/shops\/me\/errands\/[^/]+\/receipt$/, express.json({ limit: '8mb' }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// open-dispute freezes are enforced inside each handler, after authentication and record lookup

// take the exclusive database lock before the database is opened at all
require('./ops').writeServerLock(require('./store').DB_PATH);
require('./utils/auth').setTokenEpoch(require('./ops').readTokenEpoch(require('./store').DB_PATH));
// Bootstrap DB on startup
loadDb();

// ============================================================================
// Auth Middleware (CRITICAL: Member-only Shop Guard)
// ============================================================================
// stock comes in as a plain non-negative number ("12", 12, "2.5"); null, true, [] or "abc" are refused, never coerced
function isStockInput(v) {
  // numbers and numeric strings pass the same rule: up to 9 whole digits and 4 decimals, written plainly
  if (typeof v === 'number') return Number.isFinite(v) && /^\d{1,9}(\.\d{1,4})?$/.test(String(v));
  return typeof v === 'string' && /^\d{1,9}(\.\d{1,4})?$/.test(v.trim());
}

function requireMemberShop(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({
      error:
        'Chỉ cửa hàng thành viên đã đăng ký & đăng nhập mới được phép ghim vị trí hoặc cập nhật bảng khai kê mặt hàng lên bản đồ.',
      code: 'AUTH_REQUIRED'
    });
  }

  const verified = verifyToken(token, getAuthSecret());
  if (!verified) {
    return res.status(401).json({
      error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
      code: 'INVALID_TOKEN'
    });
  }

  const db = loadDb();
  const shop = db.shops.find((s) => s.id === verified.shopId && s.active !== false);
  if (!shop) {
    return res.status(401).json({
      error: 'Không tìm thấy tài khoản cửa hàng thành viên.',
      code: 'SHOP_NOT_FOUND'
    });
  }
  if ((Number(verified.payload.tv) || 0) !== (Number(shop.tokenVersion) || 0)) {
    return res.status(401).json({ error: 'Phiên đăng nhập đã bị thu hồi (mật khẩu vừa đổi). Vui lòng đăng nhập lại.', code: 'TOKEN_REVOKED' });
  }
  // production: an account still on a legacy short password may only view its profile and change the password
  const reqPath = req.originalUrl.split('?')[0];
  const allowedWhileWeak =
    (req.method === 'GET' && (reqPath === '/api/shops/me' || reqPath === '/api/auth/me')) ||
    (reqPath === '/api/shops/me' && ['PUT', 'PATCH'].includes(req.method) && req.body && req.body.password &&
      Object.keys(req.body).every((k) => k === 'password' || k === 'currentPassword'));
  if (['suspended', 'rejected'].includes(shop.verificationStatus) && !(req.method === 'GET' && (reqPath === '/api/shops/me' || reqPath === '/api/auth/me'))) {
    return res.status(403).json({ error: 'Cửa hàng đang bị tạm khóa/từ chối. Chỉ xem được hồ sơ; liên hệ Ban quản trị.', code: 'SHOP_SUSPENDED' });
  }
  if (!isDevMode() && shop.mustChangePassword && !allowedWhileWeak) {
    return res.status(403).json({ error: `Mật khẩu hiện tại quá ngắn. Vui lòng đổi mật khẩu (tối thiểu ${SHOP_PASSWORD_MIN} ký tự) trong Hồ sơ cửa hàng trước khi tiếp tục.`, code: 'PASSWORD_CHANGE_REQUIRED' });
  }
  if (!isDevMode() && shop.isDemo) {
    return res.status(403).json({
      error: 'Tài khoản shop mẫu (demo) bị khóa trên môi trường production.',
      code: 'DEMO_DISABLED_IN_PRODUCTION'
    });
  }

  if (
    req.method !== 'GET' &&
    (shop.verificationStatus === 'suspended' || shop.verificationStatus === 'rejected')
  ) {
    return res.status(403).json({
      error: 'Cửa hàng đang bị tạm khóa hoặc từ chối duyệt, không thể chỉnh sửa dữ liệu.',
      code: 'SHOP_SUSPENDED'
    });
  }

  req.shop = shop;
  req.db = db;
  next();
}

function maskBankAccount(acc) {
  const s = String(acc || '').trim();
  if (!s) return '(trống)';
  if (s.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, s.length - 4))}${s.slice(-4)}`;
}

const tracking = require('./utils/tracking');

function isOrderAccessAuthorized(req, order) {
  const token = extractBearerToken(req);
  if (token) {
    const verified = verifyToken(token, getAuthSecret());
    if (verified && verified.shopId === '__ADMIN__') return true;
    if (verified && verified.shopId === order.shopId) {
      const owner = (loadDb().shops || []).find((s) => s.id === order.shopId);
      if (shopTokenUsable(owner, verified.payload)) return true;
    }
  }
  const suppliedToken = String(
    req.headers['x-tracking-token'] ||
      (req.body && req.body.trackingToken) ||
      ''
  ).trim();
  if (order.trackingToken && suppliedToken && tracking.trackingLive(order)) {
    const a = crypto.createHash('sha256').update(suppliedToken).digest();
    const b = crypto.createHash('sha256').update(String(order.trackingToken)).digest();
    if (crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

function requireAdmin(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản Quản trị (Admin).', code: 'ADMIN_AUTH_REQUIRED' });
  }
  const verified = verifyToken(token, getAuthSecret());
  if (!verified || verified.shopId !== '__ADMIN__') {
    return res.status(403).json({ error: 'Token không có quyền quản trị Admin.', code: 'ADMIN_FORBIDDEN' });
  }
  req.db = loadDb();
  next();
}

function recordAuditLog(db, { actor, action, shopId, shopName, detail }) {
  db.auditLogs = Array.isArray(db.auditLogs) ? db.auditLogs : [];
  db.auditLogs.unshift({
    id: generateId('audit'),
    actor: actor || 'system',
    action,
    shopId: shopId || '',
    shopName: shopName || '',
    detail: detail || '',
    at: new Date().toISOString()
  });
  if (db.auditLogs.length > 300) {
    db.auditLogs = db.auditLogs.slice(0, 300);
  }
}

function recordSearchMiss(db, query) {
  const clean = String(query || '').trim();
  if (!clean || clean.length < 2) return;
  const norm = normalizeVi(clean);
  if (!norm) return;
  db.searchMisses = Array.isArray(db.searchMisses) ? db.searchMisses : [];
  const existing = db.searchMisses.find((m) => normalizeVi(m.query) === norm);
  const now = new Date().toISOString();
  if (existing) {
    existing.count = (Number(existing.count) || 0) + 1;
    existing.lastSearchedAt = now;
  } else {
    db.searchMisses.push({ query: clean, count: 1, lastSearchedAt: now });
  }
  if (db.searchMisses.length > 200) {
    db.searchMisses.sort((a, b) => (b.count || 0) - (a.count || 0));
    db.searchMisses = db.searchMisses.slice(0, 200);
  }
  saveDb(db);
}

function roundStock(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10000) / 10000;
}

function safeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createRateLimiter(maxRequests, windowMs) {
  const hits = new Map();
  return function rateLimitMiddleware(req, res, next) {
    const ip = String(req.ip || (req.connection && req.connection.remoteAddress) || 'unknown');
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
    }
    entry.count += 1;
    hits.set(ip, entry);
    if (hits.size > 5000) {
      for (const [k, v] of hits.entries()) {
        if (now > v.resetAt) hits.delete(k);
      }
    }
    if (entry.count > maxRequests) {
      return res.status(429).json({
        error: 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.',
        code: 'RATE_LIMITED'
      });
    }
    return next();
  };
}

const adminLoginLimiter = createRateLimiter(30, 15 * 60 * 1000);
const envLimit = (name, def) => Math.max(1, Number(process.env[name]) || def);
const shopLoginLimiter = createRateLimiter(envLimit('LOGIN_IP_LIMIT', 30), 15 * 60 * 1000);
const registerLimiter = createRateLimiter(envLimit('REGISTER_IP_HOURLY', 10), 60 * 60 * 1000);
const orderCreateLimiter = createRateLimiter(envLimit('ORDER_IP_LIMIT', 60), 15 * 60 * 1000);
const SHOP_PASSWORD_MIN = 10;
const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
// compared against when the login is unknown, so response time does not reveal which accounts exist
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
// failed shop logins per account: 5 wrong passwords within 15 minutes lock that account's login for 15 minutes
const LOGIN_FAIL_MAX = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const loginFails = new Map();
function loginLocked(key) {
  const f = loginFails.get(key);
  return Boolean(f && f.lockedUntil && Date.now() < f.lockedUntil);
}
function noteLoginFail(key) {
  const now = Date.now();
  let f = loginFails.get(key);
  if (!f || now - f.first > LOGIN_LOCK_MS) f = { count: 0, first: now, lockedUntil: 0 };
  f.count += 1;
  if (f.count >= LOGIN_FAIL_MAX) f.lockedUntil = now + LOGIN_LOCK_MS;
  loginFails.set(key, f);
  if (loginFails.size > 10000) for (const [k, v] of loginFails) if (now - v.first > LOGIN_LOCK_MS && now > v.lockedUntil) loginFails.delete(k);
}
const orderLookupLimiter = createRateLimiter(120, 15 * 60 * 1000);
const sseStreamLimiter = createRateLimiter(60, 15 * 60 * 1000);

// ----------------------------------------------------------------------------
// Shopee-style Real-time Notification Hub (SSE + Atomic db.json persistence)
// ----------------------------------------------------------------------------
const sseClients = new Map(); // channelKey ('SHOP:<id>' | 'CUSTOMER:<orderCode>') -> Set<res>

function registerSseClient(channelKey, res) {
  if (!sseClients.has(channelKey)) sseClients.set(channelKey, new Set());
  sseClients.get(channelKey).add(res);
}

function unregisterSseClient(channelKey, res) {
  const set = sseClients.get(channelKey);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) sseClients.delete(channelKey);
}

// password change: drop every open notification stream of the shop (devices reconnect with their own token)
// a shop token may be used only with the current tokenVersion and (production) after a legacy short password was replaced
function shopTokenUsable(shop, payload) {
  if (!shop || (Number(payload && payload.tv) || 0) !== (Number(shop.tokenVersion) || 0)) return false;
  if (shop.active === false || ['suspended', 'rejected'].includes(shop.verificationStatus)) return false;
  return !(!isDevMode() && (shop.mustChangePassword || shop.isDemo));
}

function closeShopStreams(shopId) {
  const set = sseClients.get(`SHOP:${shopId}`);
  if (!set) return 0;
  const n = set.size;
  for (const res of set) {
    try {
      res.end();
    } catch (_) {
      /* already closed */
    }
  }
  sseClients.delete(`SHOP:${shopId}`);
  return n;
}

function broadcastNotification(channelKey, notif) {
  const set = sseClients.get(channelKey);
  if (!set || set.size === 0) return;
  const payload = `id: ${notif.id}\nevent: notification\ndata: ${JSON.stringify(notif)}\n\n`;
  for (const res of set) {
    try {
      res.write(payload);
    } catch (_) {
      unregisterSseClient(channelKey, res);
    }
  }
}

function createNotification(db, { recipientType, recipientId, orderId, orderCode, type, title, message, eventKey }) {
  db.notifications = Array.isArray(db.notifications) ? db.notifications : [];
  if (eventKey) {
    const dup = db.notifications.find((n) => n.eventKey === eventKey);
    if (dup) return dup;
  }
  const now = new Date().toISOString();
  db.meta = db.meta || {};
  const prevSeq = Math.max(
    Number(db.meta.lastNotificationSeq) || 0,
    ...db.notifications.map((n) => Number(n.seq) || 0)
  );
  const nextSeq = prevSeq + 1;
  db.meta.lastNotificationSeq = nextSeq;
  const notif = {
    id: generateId('ntf'),
    seq: nextSeq,
    recipientType,
    recipientId,
    orderId: orderId || '',
    orderCode: orderCode || '',
    type,
    title: String(title || '').trim(),
    message: String(message || '').trim(),
    isRead: false,
    readAt: null,
    eventKey: eventKey || null,
    createdAt: now
  };
  db.notifications.unshift(notif);
  if (db.notifications.length > 500) {
    db.notifications = db.notifications.slice(0, 500);
  }
  // new order / new errand: queue the shop owner's Telegram alert in the same save
  require('./notify').enqueueForNotification(db, notif);
  return notif;
}

function validateBankFields(bankObj) {
  const bin = String((bankObj && bankObj.bankBin) || '').trim();
  const accNo = String((bankObj && bankObj.bankAccountNo) || '').replace(/\s+/g, '');
  const accName = String((bankObj && bankObj.bankAccountName) || '').trim();
  if (!/^\d{6}$/.test(bin) || !BANKS.some((b) => b.bin === bin)) {
    return { ok: false, error: 'Mã BIN ngân hàng không hợp lệ hoặc chưa thuộc danh sách VietQR được hỗ trợ.' };
  }
  if (!/^\d{6,20}$/.test(accNo)) {
    return { ok: false, error: 'Số tài khoản ngân hàng không hợp lệ (cần 6–20 chữ số).' };
  }
  if (!accName) {
    return { ok: false, error: 'Vui lòng nhập tên chủ tài khoản ngân hàng.' };
  }
  return { ok: true };
}

function normalizeZaloPhone(rawZalo, fallbackPhone = '') {
  const src = String(rawZalo !== undefined && rawZalo !== null && String(rawZalo).trim() !== '' ? rawZalo : fallbackPhone).trim();
  if (!src) return { ok: true, value: '' };
  const cleaned = normalizePhone(src);
  if (!/^\d{9,11}$/.test(cleaned)) {
    return { ok: false, error: 'Số Zalo không hợp lệ (cần 9–11 chữ số, ví dụ 0905111222).' };
  }
  return { ok: true, value: cleaned };
}

function parseShippingPolicyInput(body, existing = null) {
  const rawMode =
    body.shippingMode !== undefined && String(body.shippingMode).trim() !== ''
      ? String(body.shippingMode).trim().toUpperCase()
      : existing && existing.shippingMode
        ? String(existing.shippingMode).toUpperCase()
        : 'PAID';
  if (rawMode !== 'FREE' && rawMode !== 'PAID') {
    return { ok: false, error: 'Chế độ phí ship không hợp lệ (chỉ chấp nhận FREE hoặc PAID).' };
  }
  const freeShipMinOrder =
    body.freeShipMinOrder !== undefined && body.freeShipMinOrder !== ''
      ? Math.max(0, Math.round(Number(body.freeShipMinOrder) || 0))
      : existing && Number.isFinite(Number(existing.freeShipMinOrder))
        ? Number(existing.freeShipMinOrder)
        : 300000;

  if (rawMode === 'FREE') {
    return {
      ok: true,
      shippingMode: 'FREE',
      shippingFee: 0,
      baseShipFee: 0,
      shipFeePerKm: 0,
      freeShipMinOrder: 0
    };
  }

  const hasExplicitShippingFee = body.shippingFee !== undefined && body.shippingFee !== '';
  const explicitFee = hasExplicitShippingFee
    ? Math.round(Number(body.shippingFee))
    : existing && Number.isFinite(Number(existing.shippingFee))
      ? Number(existing.shippingFee)
      : 0;
  if (hasExplicitShippingFee && (!Number.isFinite(explicitFee) || explicitFee <= 0)) {
    return { ok: false, error: 'Khi chọn "Có phí ship", vui lòng nhập số tiền phí ship lớn hơn 0đ.' };
  }

  const baseShipFee =
    body.baseShipFee !== undefined && body.baseShipFee !== ''
      ? Math.max(0, Math.round(Number(body.baseShipFee) || 0))
      : explicitFee > 0
        ? explicitFee
        : existing && Number.isFinite(Number(existing.baseShipFee))
          ? Number(existing.baseShipFee)
          : 10000;
  const shipFeePerKm =
    body.shipFeePerKm !== undefined && body.shipFeePerKm !== ''
      ? Math.max(0, Math.round(Number(body.shipFeePerKm) || 0))
      : explicitFee > 0
        ? 0
        : existing && Number.isFinite(Number(existing.shipFeePerKm))
          ? Number(existing.shipFeePerKm)
          : 3000;

  const resolvedFee = explicitFee > 0 ? explicitFee : baseShipFee;
  if (resolvedFee <= 0 && shipFeePerKm <= 0) {
    return {
      ok: false,
      error: 'Khi chuyển sang "Có phí ship", vui lòng nhập giá tiền phí ship lớn hơn 0đ.'
    };
  }

  return {
    ok: true,
    shippingMode: 'PAID',
    shippingFee: resolvedFee,
    baseShipFee,
    shipFeePerKm,
    freeShipMinOrder
  };
}

function computeOrderFingerprint({
  customerPhone,
  customerName,
  customerEmail,
  customerAddress,
  customerLandmark,
  customerLat,
  customerLng,
  note,
  paymentMethod,
  items
}) {
  const normItems = (Array.isArray(items) ? items : [])
    .map((it) => `${it.productId}:${Number(it.quantity) || 0}:${String(it.selectedUnit || it.unit || '').trim().toLowerCase()}`)
    .sort()
    .join('|');
  const parts = [
    normalizePhone(customerPhone),
    String(customerName || '').trim().toLowerCase(),
    String(customerEmail || '').trim().toLowerCase(),
    String(customerAddress || '').trim().toLowerCase(),
    String(customerLandmark || '').trim().toLowerCase(),
    Number.isFinite(Number(customerLat)) ? Number(customerLat).toFixed(5) : '',
    Number.isFinite(Number(customerLng)) ? Number(customerLng).toFixed(5) : '',
    String(note || '').trim().toLowerCase(),
    String(paymentMethod || '').toUpperCase(),
    normItems
  ];
  return crypto
    .createHash('sha256')
    .update(parts.join('::'))
    .digest('hex')
    .slice(0, 32);
}

function sanitizeOrderForTracking(order) {
  const { trackingToken, idempotencyKey, idempotencyFingerprint, ...safe } = require('./utils/recon').stripRecon(order);
  // the QR / full account is only shown while the customer still has to pay
  const total = Number(order.totalAmount) || 0;
  // what is still owed: only Admin-verified money counts as paid; refunded goods are no longer owed, refunded money is owed again
  // corrupted money data is checked first: nothing is computed from it and no QR is shown
  const broken = !!require('./utils/recon').dataProblem(order);
  const { owed, net: netPaid, due } = broken ? { owed: total, net: 0, due: total } : require('./utils/recon').amountDue(order, total);
  // after the customer reported the transfer the server stops handing out the QR (an old tab cannot pay twice)
  const payable = order.vietqrUnlocked && !['PAID', 'REFUNDED', 'CUSTOMER_MARKED_PAID'].includes(order.paymentStatus) && !['CANCELLED', 'REJECTED'].includes(order.status) && due > 0 && !broken;
  const safeShop =
    safe.shop && !payable
      ? {
          ...safe.shop,
          bankAccountNo: maskBankAccount(safe.shop.bankAccountNo)
        }
      : safe.shop;
  // a fully refunded order shows no payment QR any more
  return {
    ...safe,
    shop: safeShop,
    vietqr: payable && order.vietqr ? qrWithAmount(order.vietqr, due, order.orderCode) : null,
    paymentDue: payable ? { owed, paid: Math.max(0, netPaid), due, short: !!order.paymentShort } : null
  };
}

// ============================================================================
// 1. Platform Config & Metadata
// ============================================================================
app.get('/api/health', (req, res) => {
  const db = loadDb();
  res.json({
    ok: true,
    service: 'thang-dien-da-nang-sales-map-api',
    center: CENTER,
    maxRadiusKm: MAX_RADIUS_KM,
    counts: {
      shops: db.shops.length,
      products: db.products.length,
      orders: db.orders.length
    }
  });
});

app.get('/api/config', (req, res) => {
  const db = loadDb();
  const isProd = !isDevMode();
  const demoShops = isProd
    ? []
    : db.shops.slice(0, 5).map((s) => ({
        shopId: s.id,
        shopName: s.shopName,
        phone: s.phone,
        email: s.email,
        commune: s.commune,
        category: s.category
      }));

  res.json({
    appName: CENTER.appName,
    brandName: CENTER.brandName,
    center: {
      name: CENTER.name,
      shortName: CENTER.shortName,
      commune: CENTER.commune,
      communeCode: CENTER.communeCode,
      district: CENTER.district,
      province: CENTER.province,
      provinceCode: CENTER.provinceCode,
      legacyAliases: CENTER.legacyAliases,
      lat: CENTER.lat,
      lng: CENTER.lng
    },
    adminUnits50km: ADMIN_UNITS_50KM,
    maxRadiusKm: MAX_RADIUS_KM,
    radiusFilters: RADIUS_FILTERS,
    verificationStatuses: VERIFICATION_STATUSES,
    categories: CATEGORIES,
    banks: BANKS,
    paymentMethods: PAYMENT_METHODS,
    orderStatuses: ORDER_STATUSES,
    paymentStatuses: PAYMENT_STATUSES,
    quickSuggestions: QUICK_SUGGESTIONS,
    voucherTypes: promo.VOUCHER_TYPES,
    eventTemplates: promo.buildEventTemplates(),
    memberPolicy:
      'Chỉ cửa hàng đăng ký tài khoản thành viên mới được ghim vị trí và cập nhật bảng giá mặt hàng lên bản đồ.',
    demoShops
  });
});

// ============================================================================
// 2. Member-only Shop Auth & Profile Guard
// ============================================================================
app.post('/api/auth/register', registerLimiter, (req, res) => {
  const db = loadDb();
  const body = req.body || {};

  const shopName = String(body.shopName || body.name || '').trim();
  const phone = normalizePhone(body.phone);
  const email = body.email ? String(body.email).trim().toLowerCase() : '';
  const password = String(body.password || '');

  if (!shopName) {
    return res.status(400).json({ error: 'Vui lòng nhập tên cửa hàng / hộ kinh doanh.' });
  }
  if (!phone || phone.length < 9) {
    return res.status(400).json({ error: 'Vui lòng nhập số điện thoại hợp lệ (tối thiểu 9 chữ số).' });
  }
  if (!password || password.length < SHOP_PASSWORD_MIN) {
    return res.status(400).json({ error: `Mật khẩu phải có ít nhất ${SHOP_PASSWORD_MIN} ký tự.`, code: 'WEAK_PASSWORD' });
  }

  // Enforce <= 30km from Vinh Phú, Bình Trung center
  const geoCheck = validateWithinCoverage(body.lat, body.lng, CENTER, MAX_RADIUS_KM);
  if (!geoCheck.ok) {
    return res.status(400).json({
      error: geoCheck.error,
      code: 'OUT_OF_COVERAGE_RADIUS',
      distanceFromCenterKm: geoCheck.distanceFromCenterKm,
      maxRadiusKm: MAX_RADIUS_KM,
      center: CENTER
    });
  }

  // Check duplicate phone or email
  const dupPhone = db.shops.find((s) => normalizePhone(s.phone) === phone);
  if (dupPhone) {
    return res.status(409).json({
      error: `Số điện thoại ${phone} đã được đăng ký cho cửa hàng "${dupPhone.shopName}".`
    });
  }
  if (email) {
    const dupEmail = db.shops.find(
      (s) => s.email && String(s.email).toLowerCase() === email
    );
    if (dupEmail) {
      return res.status(409).json({
        error: `Email ${email} đã được đăng ký cho cửa hàng khác.`
      });
    }
  }

  const zaloCheck = normalizeZaloPhone(body.zaloPhone, phone);
  if (!zaloCheck.ok) {
    return res.status(400).json({ error: zaloCheck.error });
  }
  const shipPolicy = parseShippingPolicyInput(body, null);
  if (!shipPolicy.ok) {
    return res.status(400).json({ error: shipPolicy.error });
  }

  const validCat = findCategory(body.category);
  const category = validCat ? validCat.id : String(body.category || 'tap_hoa').trim() || 'tap_hoa';
  const ownerName = String(body.ownerName || `Chủ shop ${shopName}`).trim();
  const bankFields = normalizeBankFields({ ...body, ownerName });
  const hasBankInput =
    Boolean(String(body.bankAccountNo || '').trim()) ||
    Boolean(String(body.bankBin || '').trim());
  if (hasBankInput && String(body.bankAccountNo || '').trim()) {
    const bankCheck = validateBankFields(bankFields);
    if (!bankCheck.ok) {
      return res.status(400).json({ error: bankCheck.error });
    }
  }
  const now = new Date().toISOString();

  const newShop = {
    id: generateId('shop'),
    ownerName,
    phone,
    zaloPhone: String(body.zaloPhone || '').trim() ? zaloCheck.value : '',
    showPhone: parseBool(body.showPhone, true),
    showZalo: parseBool(body.showZalo, true),
    email,
    passwordHash: hashPassword(password),
    shopName,
    businessCode: String(body.businessCode || '').trim(),
    category,
    description: String(body.description || '').trim(),
    address: String(body.address || `${body.commune || 'Xã Thăng Điền'}, TP. Đà Nẵng`).trim(),
    landmark: String(body.landmark || '').trim(),
    commune: String(body.commune || 'Xã Thăng Điền').trim(),
    lat: geoCheck.lat,
    lng: geoCheck.lng,
    openHours: String(body.openHours || '06:30 - 21:00').trim(),
    deliveryRadiusKm:
      body.deliveryRadiusKm !== undefined && body.deliveryRadiusKm !== ''
        ? Math.min(MAX_RADIUS_KM, Math.max(1, Number(body.deliveryRadiusKm) || 15))
        : 15,
    shippingMode: shipPolicy.shippingMode,
    shippingFee: shipPolicy.shippingFee,
    baseShipFee: shipPolicy.baseShipFee,
    shipFeePerKm: shipPolicy.shipFeePerKm,
    freeShipMinOrder: shipPolicy.freeShipMinOrder,
    ...bankFields,
    customCategories: [],
    isMember: true,
    isDemo: false,
    verificationStatus: 'pending',
    verifiedMember: false,
    active: true,
    createdAt: now,
    updatedAt: now
  };

  db.shops.push(newShop);
  recordAuditLog(db, {
    actor: `shop:${newShop.id}`,
    action: 'SHOP_REGISTERED',
    shopId: newShop.id,
    shopName: newShop.shopName,
    detail: `Đăng ký mới (${newShop.commune}, SĐT ${newShop.phone}) — trạng thái chờ Admin duyệt`
  });
  saveDb(db);

  const token = createToken(newShop.id, getAuthSecret());
  const formattedShop = formatShopPublic(newShop, db.products, {
    includeProducts: true,
    includeInactiveProducts: true
  });

  return res.status(201).json({
    token,
    shop: formattedShop
  });
});

app.post('/api/auth/login', shopLoginLimiter, (req, res) => {
  const db = loadDb();
  const body = req.body || {};
  const rawLogin = String(
    body.login || body.phone || body.email || body.username || ''
  ).trim();
  const password = String(body.password || '');

  if (!rawLogin || !password) {
    return res
      .status(400)
      .json({ error: 'Vui lòng nhập số điện thoại (hoặc email) và mật khẩu.' });
  }

  const normalizedPhoneLogin = normalizePhone(rawLogin);
  const lowerLogin = rawLogin.toLowerCase();
  const shop = db.shops.find(
    (s) =>
      s.active !== false &&
      (normalizePhone(s.phone) === normalizedPhoneLogin ||
        (s.email && String(s.email).toLowerCase() === lowerLogin))
  );
  // lock per account (phone or email both map to the same shop), or per typed login when no account matches
  const failKey = shop ? `shop:${shop.id}` : `login:${normalizedPhoneLogin || lowerLogin}`;
  if (loginLocked(failKey)) {
    return res.status(429).json({ error: 'Đăng nhập sai quá nhiều lần, tài khoản tạm khóa đăng nhập 15 phút.', code: 'LOGIN_LOCKED' });
  }

  const passOk = shop ? verifyPassword(password, shop.passwordHash) : (verifyPassword(password, DUMMY_PASSWORD_HASH), false);
  if (!passOk) {
    noteLoginFail(failKey);
    return res
      .status(401)
      .json({ error: 'Thông tin đăng nhập hoặc mật khẩu không chính xác.' });
  }
  if (!isDevMode() && shop.isDemo) {
    return res.status(403).json({
      error: 'Tài khoản shop mẫu (demo) bị khóa đăng nhập trên môi trường production.',
      code: 'DEMO_DISABLED_IN_PRODUCTION'
    });
  }

  loginFails.delete(failKey);
  const mustChangePassword = password.length < SHOP_PASSWORD_MIN;
  if (Boolean(shop.mustChangePassword) !== mustChangePassword) {
    shop.mustChangePassword = mustChangePassword;
    saveDb(db);
  }
  const token = createToken(shop.id, getAuthSecret(), shop.tokenVersion);
  const formattedShop = shopSelfView(shop, db.products);

  return res.json({
    token,
    shop: formattedShop,
    mustChangePassword
  });
});

// suspended / rejected shops only get their id, name and status (no products, bank or contact data)
function shopSelfView(shop, products) {
  if (['suspended', 'rejected'].includes(shop.verificationStatus)) {
    return { id: shop.id, name: shop.name, verificationStatus: shop.verificationStatus, verificationNote: shop.verificationNote || '' };
  }
  return formatShopPublic(shop, products, { includeProducts: true, includeInactiveProducts: true });
}

app.get('/api/auth/me', requireMemberShop, (req, res) => {
  if (['suspended', 'rejected'].includes(req.shop.verificationStatus)) return res.json({ shop: shopSelfView(req.shop) });
  const formattedShop = formatShopPublic(req.shop, req.db.products, {
    includeProducts: true,
    includeInactiveProducts: true
  });
  res.json({ shop: formattedShop });
});

app.get('/api/shops/me', requireMemberShop, (req, res) => {
  if (['suspended', 'rejected'].includes(req.shop.verificationStatus)) return res.json({ shop: shopSelfView(req.shop) });
  const formattedShop = formatShopPublic(req.shop, req.db.products, {
    includeProducts: true,
    includeInactiveProducts: true
  });
  res.json({ shop: formattedShop });
});

function handleUpdateMyShop(req, res) {
  const db = req.db;
  const shop = req.shop;
  const body = req.body || {};

  // Phase 1: Validate ALL incoming fields BEFORE mutating shop in memory (atomic rollback safety)
  const patch = {};
  const sensitiveChanges = [];
  const prevPhone = shop.phone;
  const prevLat = shop.lat;
  const prevLng = shop.lng;
  const prevBankNo = shop.bankAccountNo;

  if (body.lat !== undefined || body.lng !== undefined) {
    const nextLat = body.lat !== undefined ? body.lat : shop.lat;
    const nextLng = body.lng !== undefined ? body.lng : shop.lng;
    const geoCheck = validateWithinCoverage(nextLat, nextLng, CENTER, MAX_RADIUS_KM);
    if (!geoCheck.ok) {
      return res.status(400).json({
        error: geoCheck.error,
        code: 'OUT_OF_COVERAGE_RADIUS',
        distanceFromCenterKm: geoCheck.distanceFromCenterKm,
        maxRadiusKm: MAX_RADIUS_KM
      });
    }
    patch.lat = geoCheck.lat;
    patch.lng = geoCheck.lng;
    if (patch.lat !== prevLat || patch.lng !== prevLng) {
      sensitiveChanges.push(`Tọa độ: (${prevLat},${prevLng}) → (${patch.lat},${patch.lng})`);
    }
  }

  // changing the login phone/email or the password needs the current password (a stolen token is not enough)
  const changingLogin =
    (body.phone !== undefined && normalizePhone(body.phone) !== normalizePhone(shop.phone)) ||
    (body.email !== undefined && String(body.email || '').trim().toLowerCase() !== String(shop.email || '').toLowerCase());
  if ((changingLogin || body.password) && !(body.currentPassword && verifyPassword(String(body.currentPassword), shop.passwordHash))) {
    return res.status(400).json({ error: 'Nhập đúng mật khẩu hiện tại để đổi số điện thoại, email hoặc mật khẩu đăng nhập.', code: 'CURRENT_PASSWORD_REQUIRED' });
  }
  if (body.phone !== undefined) {
    const nextPhone = normalizePhone(body.phone);
    if (!nextPhone || nextPhone.length < 9) {
      return res.status(400).json({ error: 'Số điện thoại không hợp lệ.' });
    }
    const conflict = db.shops.find(
      (s) => s.id !== shop.id && normalizePhone(s.phone) === nextPhone
    );
    if (conflict) {
      return res.status(409).json({ error: 'Số điện thoại này đã thuộc về cửa hàng khác.' });
    }
    patch.phone = nextPhone;
  }

  if (body.email !== undefined) {
    const nextEmail = String(body.email || '').trim().toLowerCase();
    if (nextEmail) {
      const conflict = db.shops.find(
        (s) => s.id !== shop.id && s.email && s.email.toLowerCase() === nextEmail
      );
      if (conflict) {
        return res.status(409).json({ error: 'Email này đã thuộc về cửa hàng khác.' });
      }
    }
    patch.email = nextEmail;
  }

  if (body.shopName !== undefined || body.name !== undefined) {
    const nextName = String(body.shopName ?? body.name).trim();
    if (!nextName) {
      return res.status(400).json({ error: 'Tên cửa hàng không được để trống.' });
    }
    patch.shopName = nextName;
  }

  const stringFields = [
    'ownerName',
    'businessCode',
    'description',
    'address',
    'landmark',
    'commune',
    'openHours'
  ];
  for (const field of stringFields) {
    if (body[field] !== undefined) {
      patch[field] = String(body[field]).trim();
    }
  }

  if (body.category !== undefined && String(body.category).trim()) {
    const validCat = findCategory(body.category);
    patch.category = validCat ? validCat.id : String(body.category).trim();
  }

  if (body.zaloPhone !== undefined) {
    if (String(body.zaloPhone).trim() === '') {
      patch.zaloPhone = '';
    } else {
      const zaloCheck = normalizeZaloPhone(body.zaloPhone, '');
      if (!zaloCheck.ok) {
        return res.status(400).json({ error: zaloCheck.error });
      }
      patch.zaloPhone = zaloCheck.value;
    }
  }
  if (body.showPhone !== undefined) {
    patch.showPhone = parseBool(body.showPhone, shop.showPhone !== false);
  }
  if (body.showZalo !== undefined) {
    patch.showZalo = parseBool(body.showZalo, shop.showZalo !== false);
  }

  if (body.deliveryRadiusKm !== undefined && body.deliveryRadiusKm !== '') {
    patch.deliveryRadiusKm = Math.min(MAX_RADIUS_KM, Math.max(1, Number(body.deliveryRadiusKm) || 15));
  }
  if (
    body.shippingMode !== undefined ||
    body.shippingFee !== undefined ||
    body.baseShipFee !== undefined ||
    body.shipFeePerKm !== undefined ||
    body.freeShipMinOrder !== undefined
  ) {
    const shipPolicy = parseShippingPolicyInput(body, shop);
    if (!shipPolicy.ok) {
      return res.status(400).json({ error: shipPolicy.error });
    }
    patch.shippingMode = shipPolicy.shippingMode;
    patch.shippingFee = shipPolicy.shippingFee;
    patch.baseShipFee = shipPolicy.baseShipFee;
    patch.shipFeePerKm = shipPolicy.shipFeePerKm;
    patch.freeShipMinOrder = shipPolicy.freeShipMinOrder;
  }

  if (body.password) {
    if (!body.currentPassword || !verifyPassword(String(body.currentPassword), shop.passwordHash)) {
      return res.status(400).json({ error: 'Nhập đúng mật khẩu hiện tại để đổi mật khẩu.', code: 'CURRENT_PASSWORD_REQUIRED' });
    }
    if (String(body.password).length < SHOP_PASSWORD_MIN) {
      return res.status(400).json({ error: `Mật khẩu mới phải có ít nhất ${SHOP_PASSWORD_MIN} ký tự.`, code: 'WEAK_PASSWORD' });
    }
    patch.passwordHash = hashPassword(String(body.password));
    patch.tokenVersion = (Number(shop.tokenVersion) || 0) + 1;
    patch.mustChangePassword = false;
  }

  if (
    body.bankBin !== undefined ||
    body.bankShortName !== undefined ||
    body.bankAccountNo !== undefined ||
    body.bankAccountName !== undefined
  ) {
    const nextBank = normalizeBankFields(body, shop);
    const bankChanged =
      nextBank.bankAccountNo !== (prevBankNo || '') ||
      nextBank.bankBin !== (shop.bankBin || '') ||
      nextBank.bankShortName !== (shop.bankShortName || '') ||
      nextBank.bankAccountName !== (shop.bankAccountName || '');
    if (bankChanged) {
      const bankCheck = validateBankFields(nextBank);
      if (!bankCheck.ok) {
        return res.status(400).json({ error: bankCheck.error });
      }
      patch.pendingBankChange = {
        ...nextBank,
        requestedAt: new Date().toISOString()
      };
      sensitiveChanges.push(
        `Yêu cầu đổi STK VietQR (chờ Admin duyệt): ${maskBankAccount(prevBankNo)} → ${maskBankAccount(nextBank.bankAccountNo)}`
      );
    }
  }

  // Phase 2: All validations passed — apply patch atomically
  Object.assign(shop, patch);
  if (shop.phone !== prevPhone) {
    sensitiveChanges.push(`SĐT: ${prevPhone} → ${shop.phone}`);
  }
  if (sensitiveChanges.length > 0) {
    recordAuditLog(db, {
      actor: `shop:${shop.id}`,
      action: 'SENSITIVE_PROFILE_UPDATED',
      shopId: shop.id,
      shopName: shop.shopName,
      detail: sensitiveChanges.join(' | ')
    });
  }

  shop.updatedAt = new Date().toISOString();
  let securityNotif = null;
  if (patch.tokenVersion) {
    recordAuditLog(db, { actor: `shop:${shop.id}`, action: 'PASSWORD_CHANGED', shopId: shop.id, shopName: shop.shopName, detail: `IP ${req.ip || ''} · thu hồi mọi phiên cũ` });
    // whoever holds the linked chat may be the reason for the change: order alerts stop until the shop links again
    require('./notify').revokeShop(db, shop.id, 'PASSWORD', recordAuditLog);
    securityNotif = createNotification(db, { recipientType: 'SHOP', recipientId: shop.id, type: 'SECURITY', title: 'Mật khẩu vừa được đổi', message: 'Mọi thiết bị khác đã bị đăng xuất. Nếu không phải bạn đổi, hãy liên hệ Ban quản trị ngay.' });
  }
  saveDb(db);

  const formattedShop = formatShopPublic(shop, db.products, {
    includeProducts: true,
    includeInactiveProducts: true
  });
  // a password change revokes older sessions (including open notification streams); hand this device a fresh token
  if (patch.tokenVersion) {
    // tell every open device first, then drop their streams
    if (securityNotif) broadcastNotification(`SHOP:${shop.id}`, securityNotif);
    closeShopStreams(shop.id);
  }
  return res.json({ shop: formattedShop, ...(patch.tokenVersion ? { token: createToken(shop.id, getAuthSecret(), shop.tokenVersion) } : {}) });
}

app.put('/api/shops/me', requireMemberShop, handleUpdateMyShop);
app.patch('/api/shops/me', requireMemberShop, handleUpdateMyShop);

// Explicit guard if someone attempts direct unauthenticated POST /api/shops
app.post('/api/shops', (req, res) => {
  return res.status(401).json({
    error:
      'Chỉ cửa hàng đăng ký tài khoản thành viên (POST /api/auth/register) mới được ghim cửa hàng lên bản đồ.',
    code: 'MEMBER_REGISTRATION_REQUIRED'
  });
});

// ============================================================================
// 2B. Standard Catalog Templates (115 CSV items) & Shop Custom Categories
// ============================================================================
app.get('/api/catalog-templates', (req, res) => {
  const templates = loadCatalogTemplates();
  const q = normalizeVi(req.query.q || '');
  const cat = String(req.query.category || '').trim().toLowerCase();
  const filtered = templates.filter((t) => {
    if (cat && cat !== 'all' && t.category !== cat) return false;
    if (q) {
      const hay = normalizeVi(`${t.name} ${t.aliases} ${t.rawCategory}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  res.json({ total: filtered.length, templates: filtered });
});

app.get('/api/shops/me/categories', requireMemberShop, (req, res) => {
  const customCategories = Array.isArray(req.shop.customCategories)
    ? req.shop.customCategories
    : [];
  res.json({
    standardCategories: CATEGORIES,
    customCategories
  });
});

app.post('/api/shops/me/categories', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const parentCategoryId = String(body.parentCategoryId || shop.category || 'tap_hoa').trim();

  if (!name || name.length < 2) {
    return res.status(400).json({ error: 'Vui lòng nhập tên danh mục riêng (ít nhất 2 ký tự).' });
  }
  const parent = findCategory(parentCategoryId);
  if (!parent) {
    return res.status(400).json({ error: 'Danh mục chuẩn cha (parentCategoryId) không hợp lệ.' });
  }

  shop.customCategories = Array.isArray(shop.customCategories) ? shop.customCategories : [];
  const dup = shop.customCategories.find(
    (c) => normalizeVi(c.name) === normalizeVi(name)
  );
  if (dup) {
    return res.status(409).json({ error: `Danh mục riêng "${name}" đã tồn tại trong shop của bạn.` });
  }

  const created = {
    id: generateId('ccat'),
    name,
    parentCategoryId: parent.id,
    parentCategoryName: parent.shortName,
    createdAt: new Date().toISOString()
  };
  shop.customCategories.push(created);
  shop.updatedAt = new Date().toISOString();
  saveDb(db);

  return res.status(201).json({
    category: created,
    customCategories: shop.customCategories
  });
});

app.delete('/api/shops/me/categories/:catId', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  shop.customCategories = Array.isArray(shop.customCategories) ? shop.customCategories : [];
  const before = shop.customCategories.length;
  shop.customCategories = shop.customCategories.filter((c) => c.id !== req.params.catId);
  if (shop.customCategories.length === before) {
    return res.status(404).json({ error: 'Không tìm thấy danh mục riêng cần xóa.' });
  }
  for (const prod of db.products) {
    if (prod.shopId === shop.id && prod.customCategoryId === req.params.catId) {
      prod.customCategoryId = '';
      prod.customCategoryName = '';
    }
  }
  saveDb(db);
  return res.json({ ok: true, customCategories: shop.customCategories });
});

app.post('/api/shops/me/products/from-template', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  const body = req.body || {};
  const templates = loadCatalogTemplates();
  const tpl = templates.find((t) => t.id === body.templateId);
  if (!tpl) {
    return res.status(404).json({ error: 'Không tìm thấy mặt hàng mẫu trong danh mục chuẩn.' });
  }
  if (body.price === undefined || body.price === '' || Number(body.price) < 0) {
    return res.status(400).json({ error: 'Vui lòng nhập giá bán thực tế cho mặt hàng (>= 0).' });
  }

  const basePrice = Math.max(0, Math.round(Number(body.price) || 0));
  const unitOptions =
    Array.isArray(body.unitOptions) && body.unitOptions.length
      ? body.unitOptions
      : buildUnitOptionsFromTemplate(tpl, basePrice);

  let customCategoryName = '';
  if (body.customCategoryId && Array.isArray(shop.customCategories)) {
    const found = shop.customCategories.find((c) => c.id === body.customCategoryId);
    if (found) customCategoryName = found.name;
  }

  if (!isStockInput(body.stockQty) || (body.inStock !== undefined && typeof body.inStock !== 'boolean')) {
    return res.status(400).json({ error: 'Vui lòng nhập số tồn kho hiện có bằng chữ số (nhập 0 nếu đang hết hàng).', code: 'STOCK_REQUIRED' });
  }
  const product = normalizeProductInput(
    {
      templateId: tpl.id,
      name: body.name || tpl.name,
      keywords: body.keywords || tpl.aliases,
      category: body.category || tpl.category,
      customCategoryId: body.customCategoryId || '',
      customCategoryName,
      origin: body.origin || '',
      storageType: body.storageType || '',
      brand: body.brand || '',
      unit: body.unit || tpl.baseUnit,
      baseUnit: tpl.baseUnit,
      unitOptions,
      price: basePrice,
      stockQty: Number(body.stockQty),
      inStock: body.inStock !== false,
      spec: body.spec || '',
      deliveryNote: body.deliveryNote || ''
    },
    shop.id,
    shop.category,
    null
  );

  db.products.push(product);
  shop.updatedAt = new Date().toISOString();
  saveDb(db);

  return res.status(201).json({
    product,
    shop: formatShopPublic(shop, db.products, {
      includeProducts: true,
      includeInactiveProducts: true
    })
  });
});

// Quick price / stock update: validated as a whole (nothing is written unless every row is valid and
// still at the version the shop was looking at), so two phones editing at once cannot overwrite each other.
const BULK_MAX = 200;
// every change of stock (order placed, order cancelled, shop edit) moves this counter: a screen that was
// opened before the change can no longer save its old stock number over the new one
const bumpStock = (p) => {
  p.stockVersion = (Number(p.stockVersion) || 0) + 1;
};
const packUnits = (p) => (Array.isArray(p.unitOptions) ? p.unitOptions.filter((u) => (u.conversionFactor || 1) !== 1) : []);
const STALE_PRICE_DAYS = Number(process.env.STALE_PRICE_DAYS) || 14;
const priceAgeDays = (p) => Math.floor((Date.now() - Date.parse(p.priceUpdatedAt || p.createdAt || 0)) / 86400000);
const lowStockAt = (p) => (Number.isFinite(p.lowStockAt) && p.lowStockAt >= 0 ? p.lowStockAt : 5);
function productAttention(p) {
  const out = p.inStock === false || (typeof p.stockQty === 'number' && p.stockQty <= 0);
  return {
    outOfStock: out,
    lowStock: !out && typeof p.stockQty === 'number' && p.stockQty <= lowStockAt(p),
    stalePrice: priceAgeDays(p) >= STALE_PRICE_DAYS,
    packPricesToCheck: !!p.packPricesToCheck,
    stockVersion: Number(p.stockVersion) || 0,
    priceAgeDays: priceAgeDays(p)
  };
}
const bulkNum = (v, max, intOnly) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,10}(\.\d{1,3})?$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= max && (!intOnly || Number.isInteger(n)) ? n : NaN;
};
app.patch('/api/shops/me/products/bulk', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
  if (!items.length) {
    return res.status(400).json({ error: 'Danh sách cập nhật hàng loạt trống.' });
  }
  if (items.length > BULK_MAX) return res.status(400).json({ error: `Mỗi lần lưu tối đa ${BULK_MAX} mặt hàng.`, code: 'BULK_TOO_MANY' });
  const errors = [];
  const conflicts = [];
  const plan = [];
  const seen = new Set();
  for (const item of items) {
    const id = item && typeof item.id === 'string' ? item.id : '';
    const prod = id && db.products.find((p) => p.id === id && p.shopId === shop.id);
    if (!prod || seen.has(id)) {
      errors.push({ id, field: 'id' });
      continue;
    }
    seen.add(id);
    const next = {};
    if (item.price !== undefined && item.price !== '') {
      next.price = bulkNum(item.price, 1e9, true);
      if (Number.isNaN(next.price)) errors.push({ id, field: 'price' });
    }
    if (item.stockQty !== undefined && item.stockQty !== '') {
      next.stockQty = bulkNum(item.stockQty, 1e6, false);
      if (Number.isNaN(next.stockQty)) errors.push({ id, field: 'stockQty' });
    }
    if (item.lowStockAt !== undefined && item.lowStockAt !== '') {
      next.lowStockAt = bulkNum(item.lowStockAt, 1e6, false);
      if (Number.isNaN(next.lowStockAt)) errors.push({ id, field: 'lowStockAt' });
    }
    if (item.inStock !== undefined) {
      if (typeof item.inStock !== 'boolean') errors.push({ id, field: 'inStock' });
      next.inStock = item.inStock;
    }
    const touchesStock = next.stockQty !== undefined || next.inStock !== undefined;
    // stock edits must say which stock they were looking at
    if (touchesStock && !Number.isInteger(item.expectedStockVersion)) errors.push({ id, field: 'expectedStockVersion' });
    // a price edit or "giá vẫn đúng" must say which version of the product it was looking at
    if ((next.price !== undefined || item.priceConfirmed === true) && typeof item.expectedUpdatedAt !== 'string' && item.expectedUpdatedAt !== null) errors.push({ id, field: 'expectedUpdatedAt' });
    const finalQty = next.stockQty !== undefined ? next.stockQty : prod.stockQty;
    if (next.inStock === true && typeof finalQty === 'number' && finalQty <= 0) errors.push({ id, field: 'inStock' });
    if (
      (item.expectedUpdatedAt !== undefined && item.expectedUpdatedAt !== (prod.updatedAt || null)) ||
      (touchesStock && Number.isInteger(item.expectedStockVersion) && item.expectedStockVersion !== (Number(prod.stockVersion) || 0))
    ) {
      conflicts.push({ id, name: prod.name, price: prod.price, stockQty: prod.stockQty, inStock: prod.inStock !== false, stockVersion: Number(prod.stockVersion) || 0, updatedAt: prod.updatedAt || null });
    }
    plan.push({ prod, next, priceConfirmed: item.priceConfirmed === true });
  }
  if (errors.length) return res.status(400).json({ error: 'Có dòng không hợp lệ (giá là số nguyên đồng, tồn kho là số không âm). Chưa lưu dòng nào.', code: 'BULK_INVALID', errors });
  if (conflicts.length) return res.status(409).json({ error: `Tồn kho hoặc giá vừa thay đổi (có đơn mới hoặc sửa ở máy khác): ${conflicts.map((c) => c.name).slice(0, 5).join(', ')}. Tải lại rồi sửa tiếp. Chưa lưu dòng nào.`, code: 'BULK_CONFLICT', conflicts });
  const now = new Date().toISOString();
  const auditLines = [];
  for (const { prod, next, priceConfirmed } of plan) {
    const was = { price: prod.price, stockQty: prod.stockQty, inStock: prod.inStock !== false };
    if (next.price !== undefined && next.price !== prod.price) {
      prod.price = next.price;
      prod.priceUpdatedAt = now;
      // pack / wholesale units keep their own price: flag them so the shop checks them
      if (packUnits(prod).length) prod.packPricesToCheck = true;
      if (Array.isArray(prod.unitOptions) && prod.unitOptions.length) {
        const baseOpt = prod.unitOptions.find((u) => (u.conversionFactor || 1) === 1);
        if (baseOpt) baseOpt.price = next.price;
      }
    } else if (priceConfirmed || next.price !== undefined) {
      // "giá vẫn đúng": the shop re-confirmed the price today
      prod.priceUpdatedAt = now;
    }
    if (next.stockQty !== undefined) {
      prod.stockQty = Math.max(0, roundStock(next.stockQty));
      // typing a stock above 0 puts the item back on sale unless the shop said otherwise; 0 takes it off
      if (next.inStock === undefined) prod.inStock = prod.stockQty > 0;
    }
    if (next.lowStockAt !== undefined) prod.lowStockAt = next.lowStockAt;
    if (next.inStock !== undefined) prod.inStock = next.inStock;
    if (next.stockQty !== undefined || next.inStock !== undefined) bumpStock(prod);
    prod.updatedAt = now;
    const diff = [];
    if (prod.price !== was.price) diff.push(`giá ${was.price}→${prod.price}`);
    if (prod.stockQty !== was.stockQty) diff.push(`tồn ${was.stockQty}→${prod.stockQty}`);
    if ((prod.inStock !== false) !== was.inStock) diff.push(prod.inStock !== false ? 'bật còn hàng' : 'tắt còn hàng');
    if (diff.length) auditLines.push(`${prod.name}: ${diff.join(', ')}`);
  }
  shop.updatedAt = now;
  recordAuditLog(db, { actor: `shop:${shop.id}`, action: 'PRODUCTS_BULK_UPDATED', shopId: shop.id, shopName: shop.shopName, detail: `${plan.length} mặt hàng. ${auditLines.slice(0, 20).join('; ')}`.slice(0, 1500) });
  saveDb(db);
  const packWarnings = plan.filter(({ prod }) => prod.packPricesToCheck).map(({ prod }) => ({ id: prod.id, name: prod.name, units: packUnits(prod).map((u) => ({ unit: u.unit, price: u.price })) }));
  return res.json({ ok: true, updatedCount: plan.length, packWarnings, products: plan.map(({ prod }) => ({ ...prod, attention: productAttention(prod) })) });
});

app.patch('/api/shops/me/products/:productId/toggle-stock', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  const prod = db.products.find(
    (p) => p.id === req.params.productId && p.shopId === shop.id
  );
  if (!prod) {
    return res.status(404).json({ error: 'Không tìm thấy mặt hàng cần đổi trạng thái.' });
  }
  const body = req.body || {};
  // the client says which state it wants and which stock it was looking at: an old tab can no longer flip a newer change back
  if (typeof body.inStock !== 'boolean' || !Number.isInteger(body.expectedStockVersion)) {
    return res.status(400).json({ error: 'Thiếu trạng thái cần đổi hoặc phiên bản tồn kho. Tải lại trang rồi thử lại.', code: 'TOGGLE_INVALID' });
  }
  if (body.expectedStockVersion !== (Number(prod.stockVersion) || 0)) {
    return res.status(409).json({
      error: `Mặt hàng vừa thay đổi (có đơn mới hoặc sửa ở máy khác): hiện còn ${prod.stockQty}, đang ${prod.inStock !== false ? 'Còn hàng' : 'Hết hàng'}. Xem lại rồi bấm lần nữa.`,
      code: 'STOCK_CONFLICT',
      product: { id: prod.id, stockQty: prod.stockQty, inStock: prod.inStock !== false, stockVersion: Number(prod.stockVersion) || 0 }
    });
  }
  const turnOn = body.inStock;
  if (turnOn && typeof prod.stockQty === 'number' && prod.stockQty <= 0) {
    return res.status(400).json({ error: 'Tồn kho đang là 0: nhập số tồn kho trước khi bật "Còn hàng".', code: 'STOCK_EMPTY' });
  }
  if (turnOn !== (prod.inStock !== false)) {
    prod.inStock = turnOn;
    bumpStock(prod);
    prod.updatedAt = new Date().toISOString();
    recordAuditLog(db, { actor: `shop:${shop.id}`, action: 'PRODUCT_STOCK_TOGGLED', shopId: shop.id, shopName: shop.shopName, detail: `${prod.name}: ${turnOn ? 'Còn hàng' : 'Hết hàng'} (tồn ${prod.stockQty})` });
    saveDb(db);
  }
  return res.json({ product: prod });
});

// ============================================================================
// 3. Shop Inventory Catalog CRUD (Bảng khai kê mặt hàng) & Shop Orders
//    (Defined BEFORE /api/shops/:id so "me" is never shadowed)
// ============================================================================
app.get('/api/shops/me/products', requireMemberShop, (req, res) => {
  const products = req.db.products.filter((p) => p.shopId === req.shop.id).map((p) => ({ ...p, attention: productAttention(p) }));
  const count = (k) => products.filter((p) => p.attention[k]).length;
  res.json({ products, total: products.length, attention: { outOfStock: count('outOfStock'), lowStock: count('lowStock'), stalePrice: count('stalePrice'), stalePriceDays: STALE_PRICE_DAYS } });
});

app.post('/api/shops/me/products', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  const body = req.body || {};

  if (!body.name || !String(body.name).trim()) {
    return res.status(400).json({ error: 'Vui lòng nhập tên mặt hàng.' });
  }
  if (body.price === undefined || body.price === '' || Number(body.price) < 0) {
    return res.status(400).json({ error: 'Vui lòng nhập giá bán hợp lệ (>= 0).' });
  }

  if (!isStockInput(body.stockQty) || (body.inStock !== undefined && typeof body.inStock !== 'boolean')) {
    return res.status(400).json({ error: 'Vui lòng nhập số tồn kho hiện có bằng chữ số (nhập 0 nếu đang hết hàng).', code: 'STOCK_REQUIRED' });
  }

  const product = normalizeProductInput(body, shop.id, shop.category, null);
  db.products.push(product);
  shop.updatedAt = new Date().toISOString();
  saveDb(db);

  return res.status(201).json({
    product,
    shop: formatShopPublic(shop, db.products, {
      includeProducts: true,
      includeInactiveProducts: true
    })
  });
});

app.put('/api/shops/me/products/:productId', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  const { productId } = req.params;

  const idx = db.products.findIndex((p) => p.id === productId);
  if (idx === -1) {
    return res.status(404).json({ error: 'Không tìm thấy mặt hàng cần cập nhật.' });
  }
  if (db.products[idx].shopId !== shop.id) {
    return res.status(403).json({
      error: 'Bạn không có quyền chỉnh sửa mặt hàng của cửa hàng khác.'
    });
  }

  const updated = normalizeProductInput(
    req.body || {},
    shop.id,
    shop.category,
    db.products[idx]
  );
  if (!updated.name) {
    return res.status(400).json({ error: 'Tên mặt hàng không được để trống.' });
  }

  // same guard as the quick update: a stock typed before an order came in must not overwrite the deducted stock
  const before = db.products[idx];
  const body = req.body || {};
  const beforeVersion = Number(before.stockVersion) || 0;
  if ((body.stockQty !== undefined && !isStockInput(body.stockQty)) || (body.inStock !== undefined && typeof body.inStock !== 'boolean')) {
    return res.status(400).json({ error: 'Số tồn kho phải là chữ số (nhập 0 nếu đang hết hàng) và trạng thái còn hàng phải là bật hoặc tắt.', code: 'STOCK_INVALID' });
  }
  const stockChanged = updated.stockQty !== before.stockQty || (updated.inStock !== false) !== (before.inStock !== false);
  if ((body.stockQty !== undefined || body.inStock !== undefined) && (body.expectedStockVersion !== undefined ? Number(body.expectedStockVersion) !== beforeVersion : stockChanged)) {
    return res.status(409).json({
      error: `Tồn kho vừa thay đổi (có đơn mới hoặc sửa ở máy khác): hiện còn ${before.stockQty}. Kiểm tra lại số tồn kho rồi bấm Lưu.`,
      code: 'STOCK_CONFLICT',
      product: { id: before.id, stockQty: before.stockQty, inStock: before.inStock !== false, stockVersion: beforeVersion }
    });
  }
  // a form opened before the price was changed elsewhere (quick update, another device) must not put the old price back
  if (body.expectedUpdatedAt !== undefined && (body.expectedUpdatedAt || null) !== (before.updatedAt || null)) {
    return res.status(409).json({
      error: 'Mặt hàng vừa được sửa ở nơi khác (giá hoặc thông tin đã đổi). Đóng form, mở lại để xem số mới rồi sửa tiếp.',
      code: 'PRODUCT_CONFLICT',
      product: { id: before.id, price: before.price, updatedAt: before.updatedAt || null }
    });
  }
  const infoChanged = updated.price !== before.price || updated.name !== before.name || updated.unit !== before.unit || JSON.stringify(updated.unitOptions || []) !== JSON.stringify(before.unitOptions || []) || (updated.wholesalePrice || null) !== (before.wholesalePrice || null) || (updated.wholesaleMinQty || null) !== (before.wholesaleMinQty || null);
  if (infoChanged && body.expectedUpdatedAt === undefined) {
    return res.status(400).json({ error: 'Thiếu thời điểm sửa gần nhất của mặt hàng. Tải lại trang, mở lại form rồi sửa tiếp.', code: 'EXPECTED_UPDATED_AT_REQUIRED' });
  }
  // fields the form does not carry; the full form also covers pack prices, so that flag is cleared
  if (before.lowStockAt !== undefined) updated.lowStockAt = before.lowStockAt;
  // versions and timestamps move only when something really changed, so an untouched save does not make other drafts look stale
  updated.stockVersion = beforeVersion + (stockChanged ? 1 : 0);
  const untouched = !before.packPricesToCheck && Object.keys(updated).every((k) => ['updatedAt', 'priceUpdatedAt', 'stockVersion', 'lowStockAt'].includes(k) || JSON.stringify(updated[k]) === JSON.stringify(before[k]));
  if (untouched) {
    updated.updatedAt = before.updatedAt;
  } else {
    const diff = [];
    const cut = (v) => String(v == null ? '' : v).slice(0, 40);
    if (updated.name !== before.name) diff.push(`tên "${cut(before.name)}"→"${cut(updated.name)}"`);
    if (updated.price !== before.price) diff.push(`giá ${before.price}→${updated.price}`);
    if (updated.unit !== before.unit) diff.push(`đơn vị ${cut(before.unit)}→${cut(updated.unit)}`);
    const optText = (o) => (o || []).map((u) => `${cut(u.unit)}=${u.price}x${u.conversionFactor}`).join('|');
    if (optText(updated.unitOptions) !== optText(before.unitOptions)) diff.push(`đơn vị bán [${optText(before.unitOptions)}]→[${optText(updated.unitOptions)}]`);
    if ((updated.wholesalePrice || null) !== (before.wholesalePrice || null)) diff.push(`giá sỉ ${before.wholesalePrice || 'không'}→${updated.wholesalePrice || 'không'}`);
    if ((updated.wholesaleMinQty || null) !== (before.wholesaleMinQty || null)) diff.push(`SL sỉ ${before.wholesaleMinQty || 'không'}→${updated.wholesaleMinQty || 'không'}`);
    if (updated.stockQty !== before.stockQty) diff.push(`tồn ${before.stockQty}→${updated.stockQty}`);
    if ((updated.inStock !== false) !== (before.inStock !== false)) diff.push(updated.inStock !== false ? 'bật còn hàng' : 'tắt còn hàng');
    recordAuditLog(db, { actor: `shop:${shop.id}`, action: 'PRODUCT_UPDATED', shopId: shop.id, shopName: shop.shopName, detail: `${cut(updated.name)}: ${diff.join(', ') || 'sửa thông tin khác'}`.slice(0, 600) });
  }
  db.products[idx] = updated;
  shop.updatedAt = new Date().toISOString();
  saveDb(db);

  return res.json({
    product: updated,
    shop: formatShopPublic(shop, db.products, {
      includeProducts: true,
      includeInactiveProducts: true
    })
  });
});

app.delete('/api/shops/me/products/:productId', requireMemberShop, (req, res) => {
  const db = req.db;
  const shop = req.shop;
  const { productId } = req.params;

  const idx = db.products.findIndex((p) => p.id === productId);
  if (idx === -1) {
    return res.status(404).json({ error: 'Không tìm thấy mặt hàng cần xóa.' });
  }
  if (db.products[idx].shopId !== shop.id) {
    return res.status(403).json({
      error: 'Bạn không có quyền xóa mặt hàng của cửa hàng khác.'
    });
  }

  const [removed] = db.products.splice(idx, 1);
  shop.updatedAt = new Date().toISOString();
  saveDb(db);

  return res.json({
    ok: true,
    deletedId: removed.id,
    shop: formatShopPublic(shop, db.products, {
      includeProducts: true,
      includeInactiveProducts: true
    })
  });
});

app.get('/api/shops/me/orders', requireMemberShop, (req, res) => {
  const statusFilter = req.query.status ? String(req.query.status).trim().toUpperCase() : '';
  let orders = req.db.orders.filter((o) => o.shopId === req.shop.id);
  if (statusFilter && statusFilter !== 'ALL') {
    orders = orders.filter((o) => o.status === statusFilter);
  }
  orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({ orders: orders.map(sanitizeOrderForTracking), total: orders.length });
});

// Public Shop Directory & Detail
app.get('/api/shops', (req, res) => {
  const db = loadDb();
  const refLat =
    req.query.lat !== undefined && req.query.lat !== ''
      ? Number(req.query.lat)
      : CENTER.lat;
  const refLng =
    req.query.lng !== undefined && req.query.lng !== ''
      ? Number(req.query.lng)
      : CENTER.lng;

  if (!isValidLatLng(refLat, refLng)) {
    return res.status(400).json({ error: 'Tọa độ tham chiếu (lat, lng) không hợp lệ.' });
  }

  const radiusKm =
    req.query.radiusKm !== undefined && req.query.radiusKm !== ''
      ? Math.max(0.2, Number(req.query.radiusKm) || MAX_RADIUS_KM)
      : MAX_RADIUS_KM;

  const category = req.query.category ? String(req.query.category).trim().toLowerCase() : '';

  const shops = db.shops
    .filter((s) => {
      if (!isShopPubliclyVisible(s)) return false;
      const centerDist = haversineKm(CENTER.lat, CENTER.lng, s.lat, s.lng);
      if (centerDist > MAX_RADIUS_KM) return false;
      const dist = haversineKm(refLat, refLng, s.lat, s.lng);
      if (dist > radiusKm) return false;

      if (category && category !== 'all') {
        const shopMatches = String(s.category || '').toLowerCase() === category;
        const hasCatProduct = db.products.some(
          (p) =>
            p.shopId === s.id &&
            p.inStock !== false &&
            String(p.category || '').toLowerCase() === category
        );
        if (!shopMatches && !hasCatProduct) return false;
      }
      return true;
    })
    .map((s) =>
      formatShopPublic(s, db.products, {
        refLat,
        refLng,
        includeProducts: false
      })
    )
    .sort((a, b) => a.distanceKm - b.distanceKm);

  return res.json({
    center: CENTER,
    referenceLocation: { lat: refLat, lng: refLng },
    radiusKm,
    total: shops.length,
    shops
  });
});

// Favourites live on the customer's device; this returns today's public price / stock for the saved ids (read-only)
const favoritesLimiter = createRateLimiter(120, 15 * 60 * 1000);
app.post('/api/favorites/lookup', favoritesLimiter, (req, res) => {
  const body = req.body || {};
  const ids = (v, max) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x.length <= 80))].slice(0, max) : []);
  const productIds = ids(body.productIds, 60);
  const shopIds = ids(body.shopIds, 30);
  const db = loadDb();
  const visibleShop = (id) => {
    const shop = (db.shops || []).find((x) => x.id === id);
    return shop && isShopPubliclyVisible(shop) ? shop : null;
  };
  const products = productIds.map((id) => {
    const p = (db.products || []).find((x) => x.id === id);
    const shop = p && visibleShop(p.shopId);
    if (!p || !shop) return { id, status: 'REMOVED' };
    const inStock = p.inStock !== false && Number(p.stockQty) > 0;
    return {
      id,
      status: inStock ? 'OK' : 'OUT_OF_STOCK',
      shopId: shop.id,
      shopName: shop.shopName,
      name: p.name,
      unit: p.unit,
      price: p.price,
      wholesalePrice: p.wholesalePrice || null,
      wholesaleMinQty: p.wholesaleMinQty || null,
      inStock,
      priceUpdatedAt: p.priceUpdatedAt || null
    };
  });
  const shops = shopIds.map((id) => {
    const shop = visibleShop(id);
    if (!shop) return { id, status: 'REMOVED' };
    const pub = formatShopPublic(shop, db.products);
    return { id, status: 'OK', shopName: pub.shopName, categoryName: pub.categoryName, categoryIcon: pub.categoryIcon, address: pub.address, openHours: pub.openHours, inStockCount: pub.inStockCount };
  });
  return res.json({ products, shops });
});

app.get('/api/shops/:id', (req, res) => {
  const db = loadDb();
  const refLat =
    req.query.lat !== undefined && req.query.lat !== ''
      ? Number(req.query.lat)
      : CENTER.lat;
  const refLng =
    req.query.lng !== undefined && req.query.lng !== ''
      ? Number(req.query.lng)
      : CENTER.lng;

  const shop = db.shops.find(
    (s) => s.id === req.params.id && isShopPubliclyVisible(s)
  );
  if (!shop) {
    return res.status(404).json({ error: 'Không tìm thấy cửa hàng thành viên.' });
  }

  const formatted = formatShopPublic(shop, db.products, {
    refLat: isValidLatLng(refLat, refLng) ? refLat : CENTER.lat,
    refLng: isValidLatLng(refLat, refLng) ? refLng : CENTER.lng,
    includeProducts: true,
    includeInactiveProducts: false
  });

  return res.json({
    shop: formatted,
    products: formatted.products
  });
});

// ============================================================================
// 4. Keyword Search & Nearest-Shop Ranking
// ============================================================================
function handleSearch(req, res) {
  const db = loadDb();
  const rawQuery = String(req.query.q || '').trim();
  const custLat =
    req.query.lat !== undefined && req.query.lat !== ''
      ? Number(req.query.lat)
      : CENTER.lat;
  const custLng =
    req.query.lng !== undefined && req.query.lng !== ''
      ? Number(req.query.lng)
      : CENTER.lng;

  if (!isValidLatLng(custLat, custLng)) {
    return res.status(400).json({ error: 'Tọa độ khách hàng (lat, lng) không hợp lệ.' });
  }

  const radiusKm =
    req.query.radiusKm !== undefined && req.query.radiusKm !== ''
      ? Math.max(0.2, Number(req.query.radiusKm) || MAX_RADIUS_KM)
      : MAX_RADIUS_KM;

  const category = req.query.category ? String(req.query.category).trim().toLowerCase() : '';
  const sort = String(req.query.sort || 'nearest').trim().toLowerCase();

  const { normalizedQuery, tokens } = tokenizeQuery(rawQuery);
  const results = [];
  let totalMatchedProducts = 0;

  for (const shop of db.shops) {
    if (!isShopPubliclyVisible(shop)) continue;

    // Shop must reside within MAX_RADIUS_KM (50km) of Vinh Phú center
    const centerDist = haversineKm(CENTER.lat, CENTER.lng, shop.lat, shop.lng);
    if (centerDist > MAX_RADIUS_KM) continue;

    // Shop must be within requested radiusKm of customer location
    const exactCustDist = haversineKm(custLat, custLng, shop.lat, shop.lng);
    if (exactCustDist > radiusKm) continue;

    const shopProducts = db.products.filter(
      (p) => p.shopId === shop.id && p.inStock !== false
    );

    const categoryFilteredProducts =
      category && category !== 'all'
        ? shopProducts.filter(
            (p) =>
              String(p.category || '').toLowerCase() === category ||
              String(shop.category || '').toLowerCase() === category
          )
        : shopProducts;

    if (
      category &&
      category !== 'all' &&
      String(shop.category || '').toLowerCase() !== category &&
      categoryFilteredProducts.length === 0
    ) {
      continue;
    }

    let matchedProducts = [];

    if (!tokens.length) {
      matchedProducts = categoryFilteredProducts.slice().sort((a, b) => a.price - b.price);
    } else {
      const scored = [];
      for (const product of categoryFilteredProducts) {
        const score = scoreProductMatch(product, shop, tokens, normalizedQuery);
        if (score > 0) {
          scored.push({ product, score });
        }
      }
      scored.sort((a, b) => b.score - a.score || a.product.price - b.product.price);
      matchedProducts = scored.map((entry) => entry.product);

      // Fallback: if query directly names the shop/address/commune and no specific product matched
      if (matchedProducts.length === 0) {
        const shopText = buildShopSearchText(shop);
        if (matchesAllTokens(shopText, tokens)) {
          matchedProducts = categoryFilteredProducts.slice(0, 8);
        }
      }
    }

    if (tokens.length > 0 && matchedProducts.length === 0) {
      continue;
    }

    const distanceKm = roundKm(exactCustDist);
    const shipping = computeShipping(shop, exactCustDist);
    const formattedShop = formatShopPublic(shop, db.products, {
      refLat: custLat,
      refLng: custLng,
      includeProducts: false
    });

    const lowestMatchedPrice =
      matchedProducts.length > 0
        ? Math.min(...matchedProducts.map((p) => Number(p.price) || 0))
        : Number.POSITIVE_INFINITY;

    totalMatchedProducts += matchedProducts.length;

    results.push({
      shop: formattedShop,
      distanceKm,
      estimatedShipFee: shipping.estimatedShipFee,
      canDeliverToCustomer: shipping.canDeliverToCustomer,
      lowestMatchedPrice: Number.isFinite(lowestMatchedPrice) ? lowestMatchedPrice : null,
      directionsUrl: buildGoogleDirectionsUrl(custLat, custLng, shop.lat, shop.lng),
      matchedProducts
    });
  }

  if (sort === 'price_asc' || sort === 'price' || sort === 'cheapest') {
    results.sort((a, b) => {
      const pa = a.lowestMatchedPrice ?? Number.POSITIVE_INFINITY;
      const pb = b.lowestMatchedPrice ?? Number.POSITIVE_INFINITY;
      if (pa !== pb) return pa - pb;
      return a.distanceKm - b.distanceKm;
    });
  } else {
    results.sort((a, b) => {
      if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
      const pa = a.lowestMatchedPrice ?? Number.POSITIVE_INFINITY;
      const pb = b.lowestMatchedPrice ?? Number.POSITIVE_INFINITY;
      return pa - pb;
    });
  }

  if (tokens.length > 0 && results.length === 0) {
    recordSearchMiss(db, rawQuery);
  }

  return res.json({
    query: rawQuery,
    customerLocation: {
      lat: custLat,
      lng: custLng,
      distanceFromCenterKm: roundKm(haversineKm(CENTER.lat, CENTER.lng, custLat, custLng))
    },
    radiusKm,
    category: category || null,
    sort: sort === 'price_asc' ? 'price_asc' : 'nearest',
    totalMatches: results.length,
    totalMatchedProducts,
    results
  });
}
app.get('/api/search', handleSearch);

// ============================================================================
// 5. Orders & 3 Payment Methods (CASH_COD, TRANSFER_ON_DELIVERY, VIETQR_NOW)
// ============================================================================
const VALID_PAYMENT_METHODS = new Set(PAYMENT_METHODS.map((m) => m.id));

app.post('/api/orders', orderCreateLimiter, (req, res) => {
  const db = loadDb();
  const body = req.body || {};

  const shop = db.shops.find(
    (s) => s.id === body.shopId && isShopPubliclyVisible(s)
  );
  if (!shop) {
    return res.status(404).json({ error: 'Không tìm thấy cửa hàng thành viên đã được duyệt để đặt hàng.' });
  }

  const customerName = String(body.customerName || '').trim();
  const customerPhone = normalizePhone(body.customerPhone);
  const customerEmail = body.customerEmail ? String(body.customerEmail).trim() : '';
  const customerAddress = String(
    body.customerAddress || 'Giao theo vị trí ghim trên bản đồ'
  ).trim();
  const customerLandmark = String(body.customerLandmark || '').trim();
  const note = String(body.note || '').trim();

  if (!customerName) {
    return res.status(400).json({ error: 'Vui lòng nhập họ tên người nhận hàng.' });
  }
  if (!customerPhone || customerPhone.length < 9) {
    return res.status(400).json({ error: 'Vui lòng nhập số điện thoại người nhận hợp lệ.' });
  }

  const paymentMethod = String(body.paymentMethod || 'CASH_COD')
    .trim()
    .toUpperCase();
  if (!VALID_PAYMENT_METHODS.has(paymentMethod)) {
    return res.status(400).json({
      error:
        'Phương thức thanh toán không hợp lệ. Chọn CASH_COD, TRANSFER_ON_DELIVERY hoặc VIETQR_NOW.'
    });
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return res.status(400).json({ error: 'Giỏ hàng trống. Vui lòng chọn ít nhất 1 mặt hàng.' });
  }

  const hasRawLat = body.customerLat !== undefined && body.customerLat !== '' && body.customerLat !== null;
  const hasRawLng = body.customerLng !== undefined && body.customerLng !== '' && body.customerLng !== null;
  if (hasRawLat !== hasRawLng) {
    return res.status(400).json({
      error: 'Vui lòng cung cấp đủ cả vĩ độ (customerLat) và kinh độ (customerLng) giao hàng.',
      code: 'INVALID_CUSTOMER_COORDS'
    });
  }
  if (!hasRawLat) {
    return res.status(400).json({
      error: 'Vui lòng ghim vị trí nhận hàng trên bản đồ trước khi đặt.',
      code: 'CUSTOMER_LOCATION_REQUIRED'
    });
  }
  const custLat = Number(body.customerLat);
  const custLng = Number(body.customerLng);

  if (!isValidLatLng(custLat, custLng)) {
    return res.status(400).json({ error: 'Tọa độ giao hàng không hợp lệ.', code: 'INVALID_CUSTOMER_COORDS' });
  }

  const idempotencyKey = String(body.idempotencyKey || req.headers['x-idempotency-key'] || '').trim();
  const idempotencyFingerprint = computeOrderFingerprint({
    customerPhone,
    customerName,
    customerEmail,
    customerAddress,
    customerLandmark,
    customerLat: custLat,
    customerLng: custLng,
    note: `${note}|v:${String(body.voucherCode || '').trim().toUpperCase()}|p:${Math.round(Number(body.redeemPoints) || 0)}|n:${(Array.isArray(body.items) ? body.items : []).map((it) => promo.cleanText(it && it.note, 200)).join('~')}`,
    paymentMethod,
    items: body.items
  });
  if (idempotencyKey) {
    const existingOrder = (db.orders || []).find(
      (o) => o.shopId === shop.id && o.idempotencyKey && o.idempotencyKey === idempotencyKey
    );
    if (existingOrder) {
      const sameCustomer = normalizePhone(existingOrder.customerPhone) === customerPhone;
      const sameFingerprint =
        !existingOrder.idempotencyFingerprint ||
        existingOrder.idempotencyFingerprint === idempotencyFingerprint;
      if (!sameCustomer || !sameFingerprint) {
        return res.status(409).json({
          error: 'Mã chống trùng đơn (idempotencyKey) đã được dùng cho một đơn hàng khác.',
          code: 'IDEMPOTENCY_CONFLICT'
        });
      }
      const safeReplay = sanitizeOrderForTracking(existingOrder);
      return res.status(200).json({
        order: safeReplay,
        vietqr: safeReplay.vietqr,
        idempotentReplay: true
      });
    }
  }

  const orderItems = [];
  const demandByProduct = new Map();
  let subtotal = 0;

  for (const rawItem of body.items) {
    if (!rawItem || !rawItem.productId) {
      return res.status(400).json({ error: 'Mặt hàng trong đơn thiếu productId.' });
    }
    const product = db.products.find(
      (p) => p.id === rawItem.productId && p.shopId === shop.id
    );
    if (!product) {
      return res.status(400).json({
        error: `Mặt hàng (${rawItem.productId}) không thuộc cửa hàng "${shop.shopName}".`
      });
    }

    const quantity = Math.round(Number(rawItem.quantity) || 0);
    if (quantity < 1) {
      return res.status(400).json({
        error: `Số lượng đặt cho "${product.name}" phải lớn hơn hoặc bằng 1.`
      });
    }

    const requestedUnit = rawItem.selectedUnit
      ? String(rawItem.selectedUnit).trim()
      : product.unit;

    let resolvedUnit = product.unit;
    let unitPrice = Number(product.price) || 0;
    let conversionFactor = 1;
    let appliedWholesale = false;

    if (Array.isArray(product.unitOptions) && requestedUnit) {
      const matchedOpt = product.unitOptions.find(
        (u) =>
          u &&
          String(u.unit || '').toLowerCase() === requestedUnit.toLowerCase()
      );
      if (matchedOpt) {
        resolvedUnit = matchedOpt.unit;
        unitPrice = Number(matchedOpt.price) || unitPrice;
        const parsedFactor = Number(matchedOpt.conversionFactor);
        conversionFactor = Number.isFinite(parsedFactor) && parsedFactor > 0 ? roundStock(parsedFactor) : 1;
      }
    }
    // a unit the shop no longer sells is never swapped for another one behind the customer's back
    if (rawItem.selectedUnit && resolvedUnit.toLowerCase() !== requestedUnit.toLowerCase()) {
      return res.status(409).json({
        error: `Shop không còn bán "${product.name}" theo đơn vị "${requestedUnit}". Xóa món này khỏi giỏ rồi chọn lại đơn vị.`,
        code: 'UNIT_REMOVED',
        productId: product.id
      });
    }

    // Apply wholesale price when ordering primary unit at or above wholesaleMinQty
    if (
      resolvedUnit.toLowerCase() === String(product.unit || '').toLowerCase() &&
      product.wholesalePrice &&
      product.wholesaleMinQty &&
      quantity >= Number(product.wholesaleMinQty)
    ) {
      unitPrice = Number(product.wholesalePrice);
      appliedWholesale = true;
    }

    const baseUnitsDeducted = roundStock(quantity * conversionFactor);
    const totalNeeded = roundStock((demandByProduct.get(product.id) || 0) + baseUnitsDeducted);
    if (product.inStock === false || (typeof product.stockQty === 'number' && totalNeeded > roundStock(product.stockQty) + 1e-9)) {
      return res.status(400).json({
        error: `Mặt hàng "${product.name}" không đủ tồn kho (tổng cần ${totalNeeded} ${product.baseUnit || product.unit}, hiện còn ${product.stockQty ?? 0}).`,
        code: 'INSUFFICIENT_STOCK'
      });
    }
    demandByProduct.set(product.id, totalNeeded);
    const lineTotal = Math.round(unitPrice * quantity);
    subtotal += lineTotal;

    orderItems.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      quantity,
      unit: resolvedUnit,
      selectedUnit: resolvedUnit,
      conversionFactor,
      baseUnitsDeducted,
      unitPrice,
      price: unitPrice,
      appliedWholesale,
      lineTotal,
      warrantyMonths: Number(product.warrantyMonths) || 0,
      warrantyTerms: String(product.warrantyTerms || ''),
      returnPolicyType: String(product.returnPolicyType || 'NONE'),
      returnDays: Number(product.returnDays) || 0,
      returnPolicyText: String(product.returnPolicyText || ''),
      customerNote: promo.cleanText(rawItem.note, 200),
      prizePolicy: product.prizePolicy && product.prizePolicy.hasPrize ? { ...product.prizePolicy } : null
    });
  }

  // the customer agreed to the goods total shown in the cart: if prices moved since, show the new total before creating the order
  if (body.quoteOnly !== true && body.expectedSubtotal !== undefined && Number(body.expectedSubtotal) !== subtotal) {
    return res.status(409).json({
      error: `Giá vừa thay đổi: tiền hàng hiện là ${subtotal.toLocaleString('vi-VN')}đ (giỏ của bạn đang ghi ${(Number(body.expectedSubtotal) || 0).toLocaleString('vi-VN')}đ). Xem lại giỏ hàng rồi bấm đặt lần nữa.`,
      code: 'SUBTOTAL_CHANGED',
      subtotal
    });
  }
  const exactDist = haversineKm(custLat, custLng, shop.lat, shop.lng);
  const shipping = computeShipping(shop, exactDist, subtotal);
  if (!shipping.canDeliverToCustomer) {
    return res.status(400).json({
      error: `Địa chỉ giao hàng cách cửa hàng ${shipping.distanceKm}km, vượt phạm vi giao hàng tối đa (${shipping.deliveryRadiusKm}km) của ${shop.shopName}.`,
      code: 'OUT_OF_DELIVERY_RADIUS',
      distanceKm: shipping.distanceKm,
      deliveryRadiusKm: shipping.deliveryRadiusKm
    });
  }
  const phoneVerified = otp.sessionValid(db, req.get('x-phone-token'), customerPhone, getAuthSecret());
  const promoResult = promo.applyPromotions(db, shop, {
    subtotal,
    baseShippingFee: shipping.shippingFee,
    customerPhone,
    voucherCode: body.voucherCode,
    redeemPoints: body.redeemPoints,
    phoneVerified
  });
  if (promoResult.fail) {
    return res.status(promoResult.fail.status).json(promoResult.fail.body);
  }
  if (body.quoteOnly === true) {
    return res.json({
      quote: {
        subtotal,
        baseShippingFee: shipping.shippingFee,
        shippingFee: promoResult.shippingFee,
        voucher: promoResult.voucherSnapshot,
        voucherDiscount: promoResult.voucherDiscount,
        shippingDiscount: promoResult.shippingDiscount,
        pointsRedeemed: promoResult.pointsRedeemed,
        pointsDiscount: promoResult.pointsDiscount,
        pointsToEarn: promoResult.pointsToEarn,
        totalAmount: promoResult.totalAmount
      }
    });
  }
  // the order is created only for the exact amount the customer saw: goods, delivery fee, voucher and points included
  if (!Number.isInteger(body.expectedTotalAmount) || body.expectedTotalAmount !== promoResult.totalAmount) {
    const missing = !Number.isInteger(body.expectedTotalAmount) || body.expectedTotalAmount < 0;
    const cut = promoResult.voucherDiscount + promoResult.pointsDiscount;
    return res.status(missing ? 400 : 409).json({
      error: missing
        ? 'Thiếu tổng tiền khách đã xem (phải là số nguyên đồng). Tải lại trang rồi đặt lại.'
        : `Tổng tiền vừa thay đổi: hiện là ${promoResult.totalAmount.toLocaleString('vi-VN')}đ (tiền hàng ${subtotal.toLocaleString('vi-VN')}đ, phí giao ${promoResult.shippingFee.toLocaleString('vi-VN')}đ${cut > 0 ? `, giảm ${cut.toLocaleString('vi-VN')}đ` : ''}). Xem lại rồi bấm đặt lần nữa.`,
      code: missing ? 'EXPECTED_TOTAL_REQUIRED' : 'TOTAL_CHANGED',
      quote: { subtotal, shippingFee: promoResult.shippingFee, voucherDiscount: promoResult.voucherDiscount, pointsDiscount: promoResult.pointsDiscount, totalAmount: promoResult.totalAmount }
    });
  }
  const shippingFee = promoResult.shippingFee;
  const totalAmount = promoResult.totalAmount;
  const orderCode = generateOrderCode(db.orders);
  const now = new Date().toISOString();

  const paymentMeta = PAYMENT_METHODS.find((m) => m.id === paymentMethod);
  const vietqr = buildVietQr(shop, totalAmount, orderCode);

  const shopShowPhone = parseBool(shop.showPhone, true);
  const shopShowZalo = parseBool(shop.showZalo, true);
  const explicitShopZalo = String(shop.zaloPhone || '').replace(/[^\d]/g, '');
  const shopZalo = shopShowZalo
    ? explicitShopZalo || (shopShowPhone ? String(shop.phone || '').replace(/[^\d]/g, '') : '')
    : '';
  const shopSummary = {
    id: shop.id,
    shopName: shop.shopName,
    ownerName: shop.ownerName,
    phone: shopShowPhone ? shop.phone : '',
    zaloPhone: shopZalo,
    zaloUrl: shopZalo ? `https://zalo.me/${shopZalo}` : '',
    email: shop.email,
    address: shop.address,
    commune: shop.commune,
    shippingMode: shipping.shippingMode,
    lat: shop.lat,
    lng: shop.lng,
    bankBin: shop.bankBin,
    bankShortName: shop.bankShortName,
    bankAccountNo: shop.bankAccountNo,
    bankAccountName: shop.bankAccountName,
    googleMapsUrl: buildGoogleMapsUrl(shop.lat, shop.lng)
  };

  const codChangeSuggestions =
    paymentMethod === 'CASH_COD'
      ? [50000, 100000, 200000, 500000, 1000000]
          .filter((bill) => bill >= totalAmount)
          .slice(0, 3)
          .map((bill) => ({ bill, change: bill - totalAmount }))
      : [];

  const vietqrUnlocked = paymentMethod === 'VIETQR_NOW';

  const order = {
    id: generateId('ord'),
    orderCode,
    idempotencyKey: idempotencyKey || null,
    idempotencyFingerprint: idempotencyKey ? idempotencyFingerprint : null,
    trackingToken: crypto.randomBytes(12).toString('hex'),
    shopId: shop.id,
    shop: shopSummary,
    customerName,
    customerPhone,
    customerEmail,
    customerAddress,
    customerLandmark,
    customerLat: custLat,
    customerLng: custLng,
    note,
    items: orderItems,
    subtotal,
    distanceKm: shipping.distanceKm,
    canDeliverToCustomer: shipping.canDeliverToCustomer,
    isFreeShip: shipping.isFreeShip || shippingFee === 0,
    shippingMode: shipping.shippingMode,
    baseShippingFee: shipping.shippingFee,
    shippingFee,
    voucher: promoResult.voucherSnapshot,
    voucherDiscount: promoResult.voucherDiscount,
    shippingDiscount: promoResult.shippingDiscount,
    pointsRedeemed: promoResult.pointsRedeemed,
    pointsDiscount: promoResult.pointsDiscount,
    pointsToEarn: promoResult.pointsToEarn,
    phoneVerified,
    pointsEarned: 0,
    loyaltySnapshot: promoResult.loyaltySnapshot,
    totalAmount,
    paymentMethod,
    paymentMethodLabel: paymentMeta ? paymentMeta.name : paymentMethod,
    paymentStatus: 'UNPAID',
    status: 'PENDING',
    codChangeSuggestions,
    vietqrUnlocked,
    vietqr,
    directionsUrl: buildGoogleDirectionsUrl(shop.lat, shop.lng, custLat, custLng),
    statusHistory: [
      {
        status: 'PENDING',
        paymentStatus: 'UNPAID',
        note: 'Khách hàng tạo đơn hàng thành công',
        at: now
      }
    ],
    createdAt: now,
    updatedAt: now
  };

  // Deduct shared base inventory safely (quantity * conversionFactor)
  for (const item of orderItems) {
    const prod = db.products.find((p) => p.id === item.productId);
    if (prod && typeof prod.stockQty === 'number') {
      const deduct = roundStock(Number(item.baseUnitsDeducted) || item.quantity);
      prod.stockQty = roundStock(Math.max(0, prod.stockQty - deduct));
      bumpStock(prod);
      if (prod.stockQty <= 0) {
        prod.stockQty = 0;
        prod.inStock = false;
      }
    }
  }

  db.orders.push(order);
  promo.commitPromotions(db, order, promoResult);
  const shopNotif = createNotification(db, {
    recipientType: 'SHOP',
    recipientId: shop.id,
    orderId: order.id,
    orderCode: order.orderCode,
    type: 'ORDER_CREATED',
    title: `Đơn hàng mới #${order.orderCode}`,
    message: `Khách ${customerName} vừa đặt ${orderItems.length} mặt hàng · Tổng ${totalAmount.toLocaleString('vi-VN')}đ (${shippingFee === 0 ? 'Freeship' : `Ship ${shippingFee.toLocaleString('vi-VN')}đ`}). Bấm để xác nhận tiếp nhận.`,
    eventKey: `ORDER_CREATED:${order.id}`
  });
  saveDb(db);
  broadcastNotification(`SHOP:${shop.id}`, shopNotif);

  const safeCreated = sanitizeOrderForTracking(order);
  return res.status(201).json({
    trackingToken: order.trackingToken,
    order: safeCreated,
    vietqr: safeCreated.vietqr
  });
});

function findOrderByCodeOrId(db, codeOrId) {
  if (!codeOrId) return null;
  const key = String(codeOrId).trim().toLowerCase();
  return (
    db.orders.find(
      (o) =>
        String(o.orderCode || '').toLowerCase() === key ||
        String(o.id || '').toLowerCase() === key
    ) || null
  );
}

app.get('/api/orders/:orderCode', orderLookupLimiter, (req, res) => {
  const db = loadDb();
  const order = findOrderByCodeOrId(db, req.params.orderCode);
  if (!order || !isOrderAccessAuthorized(req, order)) return tracking.notFound(res);

  // Preserve snapshotted VietQR bank account from order creation; strip sensitive tokens on lookup
  const safeOrder = sanitizeOrderForTracking(order);

  return res.json({
    order: safeOrder,
    shop: safeOrder.shop,
    vietqr: safeOrder.vietqr
  });
});

// V4.7.3 "Đặt lại đơn này": compares an old order with today's price, stock and units.
// Read-only: the customer still reviews the cart and places the order.
app.get('/api/orders/:orderCode/reorder', orderLookupLimiter, (req, res) => {
  const db = loadDb();
  const order = findOrderByCodeOrId(db, req.params.orderCode);
  // one answer for "no such order" and "not your order": the route does not reveal which order codes exist
  if (!order || !isOrderAccessAuthorized(req, order)) {
    return tracking.notFound(res);
  }
  const shop = db.shops.find((s) => s.id === order.shopId && isShopPubliclyVisible(s));
  if (!shop) return res.status(409).json({ error: 'Cửa hàng của đơn này hiện không còn nhận đơn trên bản đồ.', code: 'SHOP_UNAVAILABLE' });
  const lat = Number(order.customerLat);
  const lng = Number(order.customerLng);
  const formatted = formatShopPublic(shop, db.products, {
    refLat: isValidLatLng(lat, lng) ? lat : CENTER.lat,
    refLng: isValidLatLng(lat, lng) ? lng : CENTER.lng,
    includeProducts: true,
    includeInactiveProducts: false
  });
  const left = new Map();
  const lines = (order.items || []).map((it) => {
    const line = { productId: it.productId, name: it.name, unit: it.selectedUnit || it.unit, wantedQty: Number(it.quantity) || 0, quantity: 0, oldUnitPrice: Number(it.unitPrice) || 0, newUnitPrice: null, note: it.customerNote || '', status: 'OK' };
    const product = db.products.find((x) => x.id === it.productId && x.shopId === shop.id);
    if (!product) return { ...line, status: 'REMOVED' };
    line.name = product.name;
    if (product.inStock === false || (typeof product.stockQty === 'number' && product.stockQty <= 0)) return { ...line, status: 'OUT_OF_STOCK' };
    if (!(formatted.products || []).some((x) => x.id === it.productId)) return { ...line, status: 'REMOVED' };
    let factor = 1;
    let price = Number(product.price) || 0;
    if (String(line.unit || '').toLowerCase() !== String(product.unit || '').toLowerCase()) {
      const opt = (product.unitOptions || []).find((u) => u && String(u.unit || '').toLowerCase() === String(line.unit || '').toLowerCase());
      if (!opt) return { ...line, status: 'UNIT_REMOVED' };
      line.unit = opt.unit;
      price = Number(opt.price) || price;
      const f = Number(opt.conversionFactor);
      factor = Number.isFinite(f) && f > 0 ? roundStock(f) : 1;
    } else {
      line.unit = product.unit;
    }
    if (!left.has(product.id)) left.set(product.id, product.inStock === false ? 0 : typeof product.stockQty === 'number' ? roundStock(product.stockQty) : Infinity);
    const can = Math.max(0, Math.min(line.wantedQty, Math.floor((left.get(product.id) + 1e-9) / factor)));
    left.set(product.id, left.get(product.id) - can * factor);
    line.quantity = can;
    // wholesale price follows the quantity that can actually be ordered now, as checkout does
    if (line.unit === product.unit && factor === 1 && product.wholesalePrice && product.wholesaleMinQty && can >= Number(product.wholesaleMinQty)) price = Number(product.wholesalePrice);
    line.newUnitPrice = price;
    if (can <= 0) line.status = 'OUT_OF_STOCK';
    else if (can < line.wantedQty) line.status = 'REDUCED';
    else if (price !== line.oldUnitPrice) line.status = 'PRICE_CHANGED';
    line.priceChanged = can > 0 && price !== line.oldUnitPrice;
    return line;
  });
  return res.json({
    orderCode: order.orderCode,
    shop: formatted,
    lines,
    available: lines.filter((l) => l.quantity > 0).length,
    changed: lines.filter((l) => l.status !== 'OK').length,
    oldShippingFee: Number(order.shippingFee) || 0
  });
});

app.post('/api/orders/:orderCode/confirm-transfer', orderLookupLimiter, (req, res) => {
  const db = loadDb();
  const order = findOrderByCodeOrId(db, req.params.orderCode);
  if (!order || !isOrderAccessAuthorized(req, order)) return tracking.notFound(res);
  if (order.paymentStatus === 'REFUNDED') {
    return res.status(400).json({ error: 'Đơn đã hoàn tiền toàn bộ, không cần chuyển khoản nữa.', code: 'PAYMENT_REFUNDED' });
  }
  if (require('./utils/recon').dataProblem(order)) return res.status(409).json(require('./utils/recon').DATA_INVALID.error);
  if (order.dispute && order.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại: tạm khóa đổi trạng thái/thanh toán tới khi Admin xử lý.', code: 'DISPUTE_OPEN' });
  if (order.paymentMethod === 'CASH_COD') {
    return res.status(400).json({
      error: 'Đơn hàng thanh toán tiền mặt (COD) không hỗ trợ xác nhận chuyển khoản VietQR.',
      code: 'INVALID_PAYMENT_METHOD'
    });
  }
  if (order.status === 'CANCELLED' || order.status === 'COMPLETED') {
    return res.status(400).json({
      error: `Đơn hàng đang ở trạng thái ${order.status}, không thể đánh dấu đã chuyển khoản.`,
      code: 'ORDER_CLOSED'
    });
  }
  if (order.paymentStatus === 'PAID') {
    return res.status(400).json({
      error: 'Đơn hàng đã được chủ shop xác nhận thanh toán trước đó.',
      code: 'ALREADY_PAID'
    });
  }
  if (!order.vietqrUnlocked) {
    return res.status(400).json({
      error: 'Đơn hàng chưa mở khóa thanh toán VietQR (vui lòng đợi chủ shop chuyển sang trạng thái đang giao hàng).',
      code: 'VIETQR_LOCKED'
    });
  }

  if (order.paymentStatus === 'CUSTOMER_MARKED_PAID') {
    return res.json({ order: sanitizeOrderForTracking(order), idempotent: true });
  }

  const now = new Date().toISOString();
  if (order.paymentStatus !== 'PAID') {
    order.paymentStatus = 'CUSTOMER_MARKED_PAID';
    order.customerConfirmedPaidAt = now;
    order.updatedAt = now;
    order.statusHistory = order.statusHistory || [];
    order.statusHistory.push({
      status: order.status,
      paymentStatus: 'CUSTOMER_MARKED_PAID',
      note:
        (req.body && req.body.transferNote
          ? String(req.body.transferNote).trim()
          : '') || 'Khách hàng xác nhận đã chuyển khoản VietQR',
      at: now
    });
    const paidClaimNotif = createNotification(db, {
      recipientType: 'SHOP',
      recipientId: order.shopId,
      orderId: order.id,
      orderCode: order.orderCode,
      type: 'CUSTOMER_PAID_CLAIM',
      title: `Khách báo đã chuyển khoản #${order.orderCode}`,
      message: `Khách ${order.customerName} xác nhận đã chuyển ${order.totalAmount.toLocaleString('vi-VN')}đ qua VietQR. Vui lòng kiểm tra tài khoản và xác nhận.`,
      eventKey: `CUSTOMER_PAID_CLAIM:${order.id}`
    });
    saveDb(db);
    broadcastNotification(`SHOP:${order.shopId}`, paidClaimNotif);
  }

  return res.json({ order: sanitizeOrderForTracking(order) });
});

function handleUpdateOrderStatus(req, res) {
  const db = req.db;
  const shop = req.shop;
  const order = findOrderByCodeOrId(db, req.params.id);

  if (!order) {
    return res.status(404).json({ error: 'Không tìm thấy đơn hàng cần cập nhật.' });
  }
  if (order.shopId !== shop.id) {
    return res
      .status(403)
      .json({ error: 'Bạn không có quyền cập nhật đơn hàng của cửa hàng khác.' });
  }
  if (order.dispute && order.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại: tạm khóa đổi trạng thái/thanh toán tới khi Admin xử lý.', code: 'DISPUTE_OPEN' });

  const body = req.body || {};
  let nextStatusToApply = null;
  let nextPayStatusToApply = null;

  // Validate BOTH status and paymentStatus BEFORE mutating order or stock
  if (body.status !== undefined && String(body.status).trim() !== '') {
    const nextStatus = String(body.status).trim().toUpperCase();
    if (nextStatus === 'COMPLETED' && order.dispute && order.dispute.status === 'OPEN') {
      return res.status(409).json({ error: 'Đơn đang có khiếu nại của khách, chờ Admin xử lý trước khi hoàn tất.', code: 'DISPUTE_OPEN' });
    }
    if (!ORDER_STATUSES.includes(nextStatus)) {
      return res.status(400).json({
        error: `Trạng thái đơn hàng không hợp lệ. Chấp nhận: ${ORDER_STATUSES.join(', ')}`
      });
    }
    if (order.status !== nextStatus) {
      const ALLOWED_TRANSITIONS = {
        PENDING: ['CONFIRMED', 'CANCELLED'],
        CONFIRMED: ['SHIPPING', 'CANCELLED'],
        SHIPPING: ['COMPLETED', 'CANCELLED'],
        COMPLETED: [],
        CANCELLED: []
      };
      const allowed = ALLOWED_TRANSITIONS[order.status] || [];
      if (!allowed.includes(nextStatus)) {
        return res.status(400).json({
          error: `Không thể chuyển trạng thái đơn từ ${order.status} sang ${nextStatus}.`,
          code: 'INVALID_STATE_TRANSITION'
        });
      }
      if (nextStatus === 'CANCELLED' && order.paymentStatus === 'PAID') {
        return res.status(400).json({
          error: 'Đơn hàng đã xác nhận thanh toán (PAID) không thể hủy trực tiếp; vui lòng xử lý hoàn tiền.',
          code: 'CANNOT_CANCEL_PAID_ORDER'
        });
      }
      nextStatusToApply = nextStatus;
    }
  }

  if (body.paymentStatus !== undefined && String(body.paymentStatus).trim() !== '') {
    const nextPayStatus = String(body.paymentStatus).trim().toUpperCase();
    if (!PAYMENT_STATUSES.includes(nextPayStatus)) {
      return res.status(400).json({
        error: `Trạng thái thanh toán không hợp lệ. Chấp nhận: ${PAYMENT_STATUSES.join(', ')}`
      });
    }
    if (order.paymentStatus === 'REFUNDED') {
      return res.status(400).json({ error: 'Đơn đã hoàn tiền toàn bộ, không đổi trạng thái thanh toán được.', code: 'PAYMENT_REFUNDED' });
    }
    if (order.paymentStatus !== nextPayStatus) {
      if (order.paymentStatus === 'PAID' && nextPayStatus !== 'PAID') {
        return res.status(400).json({
          error: 'Đơn hàng đã xác nhận thanh toán (PAID), không thể hoàn ngược trạng thái.',
          code: 'INVALID_PAYMENT_TRANSITION'
        });
      }
      nextPayStatusToApply = nextPayStatus;
    }
  }

  const finalStatus = nextStatusToApply || order.status;
  const finalPay = nextPayStatusToApply || order.paymentStatus;
  if (finalStatus === 'CANCELLED' && finalPay === 'PAID') {
    return res.status(400).json({
      error: 'Đơn đã hủy không thể đồng thời xác nhận đã thanh toán (và ngược lại). Vui lòng xử lý hoàn tiền riêng.',
      code: 'CANCELLED_PAID_CONFLICT'
    });
  }
  if (order.status === 'CANCELLED' && nextPayStatusToApply) {
    return res.status(400).json({
      error: 'Đơn hàng đã hủy, không thể thay đổi trạng thái thanh toán.',
      code: 'ORDER_CLOSED'
    });
  }
  // Cash on delivery: handing the goods over means the cash was collected
  // fully refunded: the only move left is cancelling the order
  if (nextStatusToApply && nextStatusToApply !== 'CANCELLED' && order.paymentStatus === 'REFUNDED') {
    return res.status(400).json({ error: 'Đơn đã hoàn tiền toàn bộ: chỉ còn hủy đơn.', code: 'ORDER_REFUNDED' });
  }
  if (nextStatusToApply === 'COMPLETED' && order.paymentMethod === 'CASH_COD' && finalPay !== 'PAID') {
    nextPayStatusToApply = 'PAID';
  }

  // transfer orders: the shop's own bank-statement receipts must cover the order before PAID
  let shopReceipts = [];
  if (nextPayStatusToApply === 'PAID') {
    const gate = require('./utils/recon').payGate(db, order, Number(order.totalAmount) || 0, body);
    if (gate.error) return res.status(gate.status).json(gate.error);
    shopReceipts = gate.receipts;
  }

  let changed = false;
  if (nextStatusToApply) {
    const prevStatus = order.status;
    order.status = nextStatusToApply;
    if (
      order.paymentMethod === 'TRANSFER_ON_DELIVERY' &&
      (nextStatusToApply === 'SHIPPING' || nextStatusToApply === 'COMPLETED')
    ) {
      order.vietqrUnlocked = true;
    }
    if (nextStatusToApply === 'CANCELLED' && prevStatus !== 'CANCELLED' && !order.stockRestored) {
      for (const item of order.items || []) {
        const prod = db.products.find((p) => p.id === item.productId);
        if (prod && typeof prod.stockQty === 'number') {
          const restore = roundStock(Number(item.baseUnitsDeducted) || item.quantity || 0);
          prod.stockQty = roundStock(prod.stockQty + restore);
          bumpStock(prod);
          if (prod.stockQty > 0) prod.inStock = true;
        }
      }
      order.stockRestored = true;
    }
    if (nextStatusToApply === 'CANCELLED' && !order.promotionsReleased) {
      promo.releasePromotions(db, order);
      order.promotionsReleased = true;
    }
    changed = true;
  }

  if (nextPayStatusToApply) {
    require('./utils/recon').applyShopReceipts(order, Number(order.totalAmount) || 0, shopReceipts);
    order.paymentStatus = nextPayStatusToApply;
    changed = true;
  }
  if (changed) {
    promo.earnPointsForOrder(db, order);
    // a completed order paid again after a revoked payment gets its points back (net, never twice)
    if (nextPayStatusToApply === 'PAID') promo.syncOrderPoints(db, order, `REPAID:${order.id}:${crypto.randomBytes(6).toString('hex')}`);
  }

  if (changed || body.note) {
    const now = new Date().toISOString();
    order.updatedAt = now;
    order.statusHistory = order.statusHistory || [];
    order.statusHistory.push({
      status: order.status,
      paymentStatus: order.paymentStatus,
      note: body.note
        ? String(body.note).trim()
        : `Chủ shop cập nhật: ${order.status} / ${order.paymentStatus}`,
      at: now
    });
    const STATUS_NOTIF_META = {
      CONFIRMED: {
        type: 'ORDER_CONFIRMED',
        title: `Shop đã tiếp nhận đơn #${order.orderCode}`,
        message: `${shop.shopName} đã xác nhận tiếp nhận và đang chuẩn bị hàng cho bạn.`
      },
      SHIPPING: {
        type: 'ORDER_SHIPPING',
        title: `Đơn #${order.orderCode} đang được giao`,
        message: `${shop.shopName} đã xuất hàng và đang giao đến địa chỉ của bạn.`
      },
      COMPLETED: {
        type: 'ORDER_COMPLETED',
        title: `Đơn #${order.orderCode} đã hoàn tất`,
        message: `Cảm ơn bạn đã mua hàng tại ${shop.shopName}!${order.pointsEarned ? ` Bạn được cộng ${order.pointsEarned} điểm thưởng.` : ''}`
      },
      CANCELLED: {
        type: 'ORDER_CANCELLED',
        title: `Đơn #${order.orderCode} đã bị hủy`,
        message: body.note ? String(body.note).trim() : `${shop.shopName} đã hủy đơn hàng.`
      }
    };
    let custNotif = null;
    if (nextStatusToApply && STATUS_NOTIF_META[nextStatusToApply]) {
      const meta = STATUS_NOTIF_META[nextStatusToApply];
      custNotif = createNotification(db, {
        recipientType: 'CUSTOMER',
        recipientId: order.orderCode,
        orderId: order.id,
        orderCode: order.orderCode,
        type: meta.type,
        title: meta.title,
        message: meta.message,
        eventKey: `${meta.type}:${order.id}:${order.statusHistory.length}`
      });
    } else if (nextPayStatusToApply === 'PAID') {
      custNotif = createNotification(db, {
        recipientType: 'CUSTOMER',
        recipientId: order.orderCode,
        orderId: order.id,
        orderCode: order.orderCode,
        type: 'PAYMENT_CONFIRMED',
        title: `Đã xác nhận thanh toán đơn #${order.orderCode}`,
        message: `${shop.shopName} đã xác nhận nhận đủ ${order.totalAmount.toLocaleString('vi-VN')}đ.`
      });
    }
    saveDb(db);
    if (custNotif) {
      broadcastNotification(`CUSTOMER:${order.orderCode}`, custNotif);
    }
  }

  return res.json({ order: sanitizeOrderForTracking(order) });
}

app.patch('/api/orders/:id/status', requireMemberShop, handleUpdateOrderStatus);
app.put('/api/orders/:id/status', requireMemberShop, handleUpdateOrderStatus);

// ============================================================================
// 5B. Shopee-style Order Notifications (Shop & Customer, Polling + SSE)
// ============================================================================
function hasStrictTrackingToken(req, order) {
  const token = String(
    req.headers['x-tracking-token'] ||
      (req.body && req.body.trackingToken) ||
      ''
  ).trim();
  return Boolean(token && order.trackingToken && tracking.trackingLive(order) && safeEqualStr(token, order.trackingToken));
}

app.get('/api/shops/me/notifications', requireMemberShop, (req, res) => {
  const db = req.db;
  const list = (db.notifications || []).filter(
    (n) => n.recipientType === 'SHOP' && n.recipientId === req.shop.id
  );
  const unreadCount = list.filter((n) => !n.isRead).length;
  return res.json({ notifications: list.slice(0, 50), unreadCount });
});

app.patch('/api/shops/me/notifications/:id/read', requireMemberShop, (req, res) => {
  const db = req.db;
  const notif = (db.notifications || []).find(
    (n) => n.id === req.params.id && n.recipientType === 'SHOP' && n.recipientId === req.shop.id
  );
  if (!notif) {
    return res.status(404).json({ error: 'Không tìm thấy thông báo.' });
  }
  notif.isRead = true;
  notif.readAt = notif.readAt || new Date().toISOString();
  saveDb(db);
  return res.json({ notification: notif });
});

app.patch('/api/shops/me/notifications/read-all', requireMemberShop, (req, res) => {
  const db = req.db;
  const now = new Date().toISOString();
  let updated = 0;
  for (const n of db.notifications || []) {
    if (n.recipientType === 'SHOP' && n.recipientId === req.shop.id && !n.isRead) {
      n.isRead = true;
      n.readAt = now;
      updated++;
    }
  }
  if (updated > 0) saveDb(db);
  return res.json({ ok: true, updated });
});

app.get('/api/orders/:orderCode/notifications', orderLookupLimiter, (req, res) => {
  const db = loadDb();
  const order = findOrderByCodeOrId(db, req.params.orderCode);
  if (!order || !hasStrictTrackingToken(req, order)) return tracking.notFound(res);
  const list = (db.notifications || []).filter(
    (n) => n.recipientType === 'CUSTOMER' && n.recipientId === order.orderCode
  );
  const unreadCount = list.filter((n) => !n.isRead).length;
  return res.json({
    orderCode: order.orderCode,
    status: order.status,
    paymentStatus: order.paymentStatus,
    notifications: list.slice(0, 30),
    unreadCount
  });
});

app.patch('/api/orders/:orderCode/notifications/:id/read', orderLookupLimiter, (req, res) => {
  const db = loadDb();
  const order = findOrderByCodeOrId(db, req.params.orderCode);
  if (!order || !hasStrictTrackingToken(req, order)) return tracking.notFound(res);
  const notif = (db.notifications || []).find(
    (n) => n.id === req.params.id && n.recipientType === 'CUSTOMER' && n.recipientId === order.orderCode
  );
  if (!notif) return res.status(404).json({ error: 'Không tìm thấy thông báo.' });
  notif.isRead = true;
  notif.readAt = notif.readAt || new Date().toISOString();
  saveDb(db);
  return res.json({ notification: notif });
});

app.get('/api/notifications/stream', sseStreamLimiter, (req, res) => {
  const db = loadDb();
  let channelKey = null;
  let sseTv = null;
  let sseExp = null;
  let recipientType = null;
  let recipientId = null;

  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const payload = verifyToken(token, getAuthSecret());
    if (payload && payload.shopId && payload.shopId !== '__ADMIN__') {
      const shop = db.shops.find((s) => s.id === payload.shopId && s.active !== false);
      const tvOk = shopTokenUsable(shop, payload.payload) && !['suspended', 'rejected'].includes(shop.verificationStatus);
      if (shop && tvOk && !(!isDevMode() && shop.isDemo)) {
        sseExp = Number(payload.payload.exp) || null;
        channelKey = `SHOP:${shop.id}`;
        sseTv = Number(payload.payload.tv) || 0;
        recipientType = 'SHOP';
        recipientId = shop.id;
      }
    }
  } else if (req.query.orderCode) {
    const order = findOrderByCodeOrId(db, req.query.orderCode);
    if (order && hasStrictTrackingToken(req, order)) {
      channelKey = `CUSTOMER:${order.orderCode}`;
      recipientType = 'CUSTOMER';
      recipientId = order.orderCode;
    }
  }

  if (!channelKey) {
    return res.status(403).json({ error: 'Chưa xác thực kênh thông báo.', code: 'NOTIFICATION_AUTH_REQUIRED' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, channel: channelKey })}\n\n`);

  // Replay missed notifications when client sends Last-Event-ID / lastEventId
  const lastEventId = String(req.headers['last-event-id'] || req.query.lastEventId || '').trim();
  if (lastEventId) {
    const mine = (db.notifications || [])
      .filter((n) => n.recipientType === recipientType && n.recipientId === recipientId)
      .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
    const anchor = mine.find((n) => n.id === lastEventId || String(n.seq) === lastEventId);
    const anchorSeq = anchor ? Number(anchor.seq) || 0 : Number(lastEventId) || 0;
    for (const n of mine) {
      if ((Number(n.seq) || 0) > anchorSeq) {
        res.write(`id: ${n.id}\nevent: notification\ndata: ${JSON.stringify(n)}\n\n`);
      }
    }
  }

  registerSseClient(channelKey, res);
  const heartbeat = setInterval(() => {
    try {
      // re-check the shop on every heartbeat: suspended or password changed -> close the stream
      if (sseExp && Date.now() > sseExp) {
        clearInterval(heartbeat);
        unregisterSseClient(channelKey, res);
        return res.end();
      }
      if (recipientType === 'CUSTOMER') {
        // the customer's stream ends when the tracking token of the order expires
        const o = findOrderByCodeOrId(loadDb(), recipientId);
        if (!o || !tracking.trackingLive(o)) {
          clearInterval(heartbeat);
          unregisterSseClient(channelKey, res);
          return res.end();
        }
      }
      if (sseTv !== null) {
        const s = loadDb().shops.find((x) => `SHOP:${x.id}` === channelKey);
        if (!s || s.active === false || ['suspended', 'rejected'].includes(s.verificationStatus) || !shopTokenUsable(s, { tv: sseTv })) {
          clearInterval(heartbeat);
          unregisterSseClient(channelKey, res);
          return res.end();
        }
      }
      res.write(': heartbeat\n\n');
    } catch (_) {
      clearInterval(heartbeat);
      unregisterSseClient(channelKey, res);
    }
  }, Number(process.env.SSE_HEARTBEAT_MS) >= 100 ? Number(process.env.SSE_HEARTBEAT_MS) : 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unregisterSseClient(channelKey, res);
  });
});

// ============================================================================
// 6. Admin Portal APIs (Shop Registration Verification, Audit Logs, Stats)
// ============================================================================
app.post('/api/admin/login', adminLoginLimiter, (req, res) => {
  const creds = getAdminCredentials();
  if (!creds.username || !creds.password) {
    return res.status(503).json({
      error: 'Tài khoản Admin chưa được cấu hình qua biến môi trường ADMIN_USER / ADMIN_PASS.',
      code: 'ADMIN_NOT_CONFIGURED'
    });
  }
  const body = req.body || {};
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (
    !username ||
    !password ||
    !safeEqualStr(username, creds.username) ||
    !safeEqualStr(password, creds.password)
  ) {
    return res.status(401).json({ error: 'Tài khoản hoặc mật khẩu Admin không đúng.' });
  }
  const token = createToken('__ADMIN__', getAuthSecret(), 0, ADMIN_TOKEN_TTL_MS);
  return res.json({
    token,
    admin: { username: creds.username }
  });
});

app.get('/api/admin/shops', requireAdmin, (req, res) => {
  const db = req.db;
  const statusFilter = String(req.query.status || '').trim().toLowerCase();
  const q = normalizeVi(req.query.q || '');

  const shops = db.shops
    .map((s) => {
      const shopProducts = db.products.filter((p) => p.shopId === s.id);
      const shopOrders = db.orders.filter((o) => o.shopId === s.id);
      const cat = findCategory(s.category);
      const { passwordHash, demoPasswordHint, ...rest } = s;
      return {
        ...rest,
        verificationStatus: s.verificationStatus || 'approved',
        categoryName: cat ? cat.shortName : s.category,
        categoryIcon: cat ? cat.icon : '🏪',
        distanceFromCenterKm: roundKm(haversineKm(CENTER.lat, CENTER.lng, s.lat, s.lng)),
        productCount: shopProducts.length,
        orderCount: shopOrders.length,
        googleMapsUrl: buildGoogleMapsUrl(s.lat, s.lng)
      };
    })
    .filter((s) => {
      if (statusFilter && statusFilter !== 'all' && s.verificationStatus !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = normalizeVi(
          `${s.shopName} ${s.ownerName} ${s.phone} ${s.email} ${s.address} ${s.commune} ${s.businessCode}`
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const rank = { pending: 0, approved: 1, suspended: 2, rejected: 3 };
      const ra = rank[a.verificationStatus] ?? 4;
      const rb = rank[b.verificationStatus] ?? 4;
      if (ra !== rb) return ra - rb;
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });

  return res.json({ total: shops.length, shops });
});

app.patch('/api/admin/shops/:id/verification', requireAdmin, (req, res) => {
  const db = req.db;
  const shop = db.shops.find((s) => s.id === req.params.id);
  if (!shop) {
    return res.status(404).json({ error: 'Không tìm thấy hồ sơ cửa hàng.' });
  }
  const nextStatus = String((req.body && req.body.verificationStatus) || '').trim().toLowerCase();
  if (!VERIFICATION_STATUSES.includes(nextStatus)) {
    return res.status(400).json({
      error: `Trạng thái duyệt không hợp lệ. Chấp nhận: ${VERIFICATION_STATUSES.join(', ')}`
    });
  }
  const reason = String((req.body && req.body.reason) || '').trim();
  const prevStatus = shop.verificationStatus || 'approved';
  shop.verificationStatus = nextStatus;
  if (['suspended', 'rejected'].includes(nextStatus)) {
    closeShopStreams(shop.id);
    require('./notify').revokeShop(db, shop.id, 'SUSPENDED', recordAuditLog);
  }
  shop.verifiedMember = nextStatus === 'approved';
  shop.verificationNote = reason;
  shop.updatedAt = new Date().toISOString();

  recordAuditLog(db, {
    actor: `admin:${ADMIN_CREDENTIALS.username}`,
    action: 'ADMIN_VERIFICATION_CHANGED',
    shopId: shop.id,
    shopName: shop.shopName,
    detail: `${prevStatus} → ${nextStatus}${reason ? ` (${reason})` : ''}`
  });
  saveDb(db);

  return res.json({
    ok: true,
    shop: formatShopPublic(shop, db.products, { includeProducts: false })
  });
});

app.patch('/api/admin/shops/:id/bank-approval', requireAdmin, (req, res) => {
  const db = req.db;
  const shop = db.shops.find((s) => s.id === req.params.id);
  if (!shop) {
    return res.status(404).json({ error: 'Không tìm thấy cửa hàng.' });
  }
  if (!shop.pendingBankChange) {
    return res.status(400).json({ error: 'Cửa hàng không có yêu cầu đổi tài khoản VietQR đang chờ duyệt.' });
  }
  if (!req.body || typeof req.body.approve !== 'boolean') {
    return res.status(400).json({
      error: 'Thiếu trường approve (phải là boolean true hoặc false).',
      code: 'INVALID_APPROVE_FLAG'
    });
  }
  const approve = req.body.approve;
  const prevAcc = shop.bankAccountNo;
  const nextAcc = shop.pendingBankChange.bankAccountNo;
  if (approve) {
    shop.bankBin = shop.pendingBankChange.bankBin;
    shop.bankShortName = shop.pendingBankChange.bankShortName;
    shop.bankAccountNo = shop.pendingBankChange.bankAccountNo;
    shop.bankAccountName = shop.pendingBankChange.bankAccountName;
  }
  delete shop.pendingBankChange;
  shop.updatedAt = new Date().toISOString();
  recordAuditLog(db, {
    actor: `admin:${ADMIN_CREDENTIALS.username}`,
    action: approve ? 'ADMIN_BANK_APPROVED' : 'ADMIN_BANK_REJECTED',
    shopId: shop.id,
    shopName: shop.shopName,
    detail: `${approve ? 'Duyệt' : 'Từ chối'} đổi STK VietQR: ${maskBankAccount(prevAcc)} → ${maskBankAccount(nextAcc)}`
  });
  saveDb(db);
  return res.json({ ok: true, approved: approve, bankAccountNo: shop.bankAccountNo });
});

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  const db = req.db;
  const counts = {
    totalShops: db.shops.length,
    pendingShops: db.shops.filter((s) => (s.verificationStatus || 'approved') === 'pending').length,
    approvedShops: db.shops.filter((s) => (s.verificationStatus || 'approved') === 'approved').length,
    rejectedShops: db.shops.filter((s) => s.verificationStatus === 'rejected').length,
    suspendedShops: db.shops.filter((s) => s.verificationStatus === 'suspended').length,
    totalProducts: db.products.length,
    totalOrders: db.orders.length,
    catalogTemplatesCount: loadCatalogTemplates().length
  };
  const searchMisses = (db.searchMisses || [])
    .slice()
    .sort((a, b) => (b.count || 0) - (a.count || 0))
    .slice(0, 20);
  const auditLogs = (db.auditLogs || []).slice(0, 50);

  return res.json({ counts, searchMisses, auditLogs });
});

// Catch-all for unknown /api routes
require('./routes-v44')(app, {
  requireMemberShop,
  requireAdmin,
  createRateLimiter,
  recordAuditLog,
  createNotification,
  broadcastNotification,
  findOrderByCodeOrId,
  hasStrictTrackingToken,
  promo,
  routing,
  directory
});

require('./routes-v45')(app, {
  requireMemberShop,
  requireAdmin,
  createRateLimiter,
  recordAuditLog,
  createNotification,
  broadcastNotification,
  handleSearch
});

require('./routes-v46')(app, { requireAdmin, createRateLimiter, recordAuditLog });
require('./routes-v462')(app, { requireAdmin, createRateLimiter, recordAuditLog, createNotification, broadcastNotification, findOrderByCodeOrId });
require('./notify').registerRoutes(app, { requireMemberShop, requireAdmin, createRateLimiter, recordAuditLog });

app.use('/api', (req, res) => {
  res.status(404).json({
    error: `Không tìm thấy API endpoint: ${req.method} ${req.originalUrl}`
  });
});

// Dedicated Admin Management Page
app.get('/admin', (req, res) => {
  const adminHtml = path.join(PUBLIC_DIR, 'admin.html');
  if (fs.existsSync(adminHtml)) {
    return res.sendFile(adminHtml);
  }
  return res.status(404).send('Admin page not found');
});

// the service worker and the app manifest are always read fresh: a stale worker would keep old notification code
app.get('/sw.js', (req, res) => {
  res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  res.sendFile(path.join(PUBLIC_DIR, 'sw.js'));
});
app.get('/manifest.webmanifest', (req, res) => {
  res.set({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.sendFile(path.join(PUBLIC_DIR, 'manifest.webmanifest'));
});

// Static Frontend Hosting from d:\dich vu ban hang\public
app.use(express.static(PUBLIC_DIR));

app.get('*', (req, res) => {
  const indexHtml = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    return res.sendFile(indexHtml);
  }
  return res.status(200).json({
    service: 'Bản đồ bán hàng thực tế Vinh Phú - Bình Trung (50km)',
    apiReady: true,
    note: 'Frontend public/index.html chưa khởi tạo hoặc đang được xây dựng.'
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('[server error]', err);
  res.status(500).json({
    error: 'Đã xảy ra lỗi hệ thống trên máy chủ.',
    detail: process.env.NODE_ENV === 'production' ? undefined : err.message
  });
});

let serverInstance = null;

// one-time: tokens issued before V4.6.4 carry no password policy, so every shop signs in again
// (and a legacy short password is then flagged for a forced change)
function runMigrations() {
  const db = loadDb();
  db.meta = db.meta || {};
  db.meta.migrations = db.meta.migrations || {};
  if (db.meta.migrations.v464TokenReset) return;
  for (const s of db.shops || []) s.tokenVersion = (Number(s.tokenVersion) || 0) + 1;
  db.meta.migrations.v464TokenReset = new Date().toISOString();
  recordAuditLog(db, { actor: 'system', action: 'MIGRATION_V464_TOKEN_RESET', detail: `${(db.shops || []).length} shop phải đăng nhập lại` });
  saveDb(db);
}

function startServer(port = PORT) {
  if (!isDevMode()) {
    const authSec = String(process.env.AUTH_SECRET || '').trim();
    const creds = getAdminCredentials();
    if (authSec.length < 16 || !creds.username || creds.password.length < 8) {
      return Promise.reject(
        new Error(
          'Production yêu cầu cấu hình AUTH_SECRET (>=16 ký tự), ADMIN_USER và ADMIN_PASS (>=8 ký tự).'
        )
      );
    }
  }
  try {
    runMigrations();
  } catch (err) {
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const srv = app.listen(port, () => {
      serverInstance = srv;
      scheduleBackups();
      require('./notify').startWorkers();
      console.log(
        `[ThangDien-SalesMap] Server running at http://localhost:${srv.address().port}`
      );
      resolve(srv);
    });
    srv.on('error', reject);
  });
}

// Automatic verified backups: default every 24h outside development/test (BACKUP_INTERVAL_HOURS=0 disables)
function scheduleBackups() {
  const hours = Number(process.env.BACKUP_INTERVAL_HOURS ?? (isDevMode() ? 0 : 24));
  if (!(hours > 0)) return;
  const ops = require('./ops');
  const { DB_PATH } = require('./store');
  const run = () =>
    ops
      .backupDb(DB_PATH, ops.backupDir(DB_PATH), process.env.BACKUP_KEEP ?? 14)
      .then((r) => {
        console.log(`[backup] ${r.file} (${r.size} bytes)`);
        const db = loadDb();
        db.meta.lastBackup = { file: r.file, size: r.size, at: new Date().toISOString() };
        delete db.meta.lastBackupError;
        saveDb(db);
      })
      .catch((err) => {
        console.error('[backup] FAILED:', err.message);
        try {
          const db = loadDb();
          db.meta.lastBackupError = { message: String(err.message).slice(0, 300), at: new Date().toISOString() };
          recordAuditLog(db, { actor: 'system', action: 'BACKUP_FAILED', detail: String(err.message).slice(0, 300) });
          saveDb(db);
        } catch (_) {
          /* database unavailable: console log above is the alert */
        }
      });
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, hours * 3600 * 1000).unref();
}

if (require.main === module) {
  startServer(PORT).catch((err) => {
    console.error('[ThangDien-SalesMap] Failed to start server:', err.message);
    process.exit(1);
  });
}

module.exports = {
  app,
  startServer,
  getServer: () => serverInstance
};
