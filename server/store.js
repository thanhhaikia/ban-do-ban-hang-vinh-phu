'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CENTER, MAX_RADIUS_KM, isDevMode, findCategory, findBank } = require('./config');
const {
  haversineKm,
  roundKm,
  computeShipping,
  buildGoogleMapsUrl
} = require('./utils/geo');
const { formatKeywordsString, parseKeywordList, toUpperAsciiName } = require('./utils/text');

const DATA_DIR = path.join(__dirname, 'data');
const sqlite = require('./sqlite');

// DB_PATH points at the SQLite file. A legacy "*.json" path is still accepted:
// the SQLite file is created next to it and the JSON is imported once.
const RAW_DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(DATA_DIR, 'db.sqlite');
const DB_PATH = /\.json$/i.test(RAW_DB_PATH) ? RAW_DB_PATH.replace(/\.json$/i, '.sqlite') : RAW_DB_PATH;
const LEGACY_JSON_PATH = /\.json$/i.test(RAW_DB_PATH) ? RAW_DB_PATH : path.join(path.dirname(DB_PATH), 'db.json');

let dbCache = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function parseBool(val, fallback = true) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const s = String(val).trim().toLowerCase();
  if (s === 'false' || s === '0' || s === 'no' || s === 'off' || s === '') return false;
  if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
  return fallback;
}

function roundDecimal(val, decimals = 4) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(num * factor) / factor;
}

function maskBankAccountPublic(accountNo) {
  const s = String(accountNo || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '*'.repeat(s.length);
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}

function metaForDisk(db) {
  // Never persist env-provided AUTH_SECRET plaintext into the database
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim() && db.meta.authSecret) {
    const { authSecret, ...restMeta } = db.meta;
    return restMeta;
  }
  return db.meta;
}

function saveDb(db = dbCache) {
  if (!db) return;
  db.meta = db.meta || {};
  db.meta.updatedAt = new Date().toISOString();
  try {
    sqlite.writeAll(DB_PATH, db, metaForDisk(db));
  } catch (err) {
    // Transaction rolled back: drop the in-memory state so it is re-read from disk
    dbCache = null;
    throw new Error(`Không thể lưu database an toàn: ${err.message}`);
  }
}

function emptyDatabase() {
  const now = new Date().toISOString();
  const db = { meta: { version: '4.4.0', createdAt: now, updatedAt: now } };
  for (const name of sqlite.COLLECTION_NAMES) db[name] = [];
  return db;
}

function readLegacyJson() {
  if (!LEGACY_JSON_PATH || !fs.existsSync(LEGACY_JSON_PATH)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(LEGACY_JSON_PATH, 'utf8'));
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.shops) ||
      !Array.isArray(parsed.products) ||
      !Array.isArray(parsed.orders)
    ) {
      throw new Error('Cấu trúc schema db.json không hợp lệ (thiếu shops/products/orders).');
    }
    return parsed;
  } catch (err) {
    const backupPath = `${LEGACY_JSON_PATH}.corrupt.${Date.now()}.bak`;
    try {
      fs.copyFileSync(LEGACY_JSON_PATH, backupPath);
    } catch (_) {}
    console.error(`[store] CRITICAL: Corrupted db.json backed up to ${backupPath}:`, err.message);
    throw new Error(`Database JSON bị hỏng (đã sao lưu tại ${path.basename(backupPath)}): ${err.message}`);
  }
}

function invalidateDbCache() {
  dbCache = null;
}

function loadDb() {
  if (dbCache) return dbCache;
  ensureDataDir();

  if (sqlite.hasData(DB_PATH)) {
    dbCache = sqlite.readAll(DB_PATH);
  } else {
    // First run on SQLite: migrate the legacy db.json (kept untouched as a backup), else start fresh
    const legacy = readLegacyJson();
    if (legacy) {
      dbCache = legacy;
      dbCache.meta = dbCache.meta || {};
      dbCache.meta.migratedFromJsonAt = new Date().toISOString();
      console.log(`[store] Migrated legacy JSON database -> ${DB_PATH}`);
    } else if (!isDevMode()) {
      dbCache = emptyDatabase();
    } else {
      const { buildInitialDatabase } = require('./data/seed');
      dbCache = buildInitialDatabase();
    }
    for (const name of sqlite.COLLECTION_NAMES) {
      dbCache[name] = Array.isArray(dbCache[name]) ? dbCache[name] : [];
    }
    saveDb(dbCache);
  }

  dbCache.meta = dbCache.meta || {};
  if (!process.env.AUTH_SECRET && !dbCache.meta.authSecret) {
    dbCache.meta.authSecret = crypto.randomBytes(32).toString('hex');
    saveDb(dbCache);
  }
  for (const name of sqlite.COLLECTION_NAMES) {
    dbCache[name] = Array.isArray(dbCache[name]) ? dbCache[name] : [];
  }
  dbCache.shops = dbCache.shops.map((s) => ({
    ...s,
    showPhone: parseBool(s.showPhone, true),
    showZalo: parseBool(s.showZalo, true)
  }));

  return dbCache;
}

function resetDbFromSeed() {
  const { buildInitialDatabase } = require('./data/seed');
  dbCache = buildInitialDatabase();
  for (const name of sqlite.COLLECTION_NAMES) {
    dbCache[name] = Array.isArray(dbCache[name]) ? dbCache[name] : [];
  }
  saveDb(dbCache);
  return dbCache;
}

function getAuthSecret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim()) {
    return process.env.AUTH_SECRET.trim();
  }
  const db = loadDb();
  return db.meta.authSecret;
}

function generateId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

function generateOrderCode(existingOrders = []) {
  const existingSet = new Set(
    existingOrders.map((o) => String(o.orderCode || '').toUpperCase())
  );
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (let attempt = 0; attempt < 20; attempt++) {
    let suffix = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      suffix += alphabet[bytes[i] % alphabet.length];
    }
    const code = `VP-${suffix}`;
    if (!existingSet.has(code)) return code;
  }
  return `VP-${Date.now().toString(36).toUpperCase()}`;
}

function normalizeUnitOptions(rawOptions, primaryUnit, primaryPrice, existingOptions = []) {
  const baseUnit = String(primaryUnit || 'Sản phẩm').trim() || 'Sản phẩm';
  const basePrice = Math.max(0, Math.round(Number(primaryPrice) || 0));
  const existingFactorByUnit = new Map();
  if (Array.isArray(existingOptions)) {
    for (const ex of existingOptions) {
      if (ex && ex.unit && Number.isFinite(Number(ex.conversionFactor)) && Number(ex.conversionFactor) > 0) {
        existingFactorByUnit.set(
          String(ex.unit).trim().toLowerCase(),
          Math.max(0.0001, roundDecimal(Number(ex.conversionFactor), 4))
        );
      }
    }
  }

  let parsed = [];
  if (Array.isArray(rawOptions)) {
    parsed = rawOptions;
  } else if (typeof rawOptions === 'string' && rawOptions.trim()) {
    const trimmed = rawOptions.trim();
    if (trimmed.startsWith('[')) {
      try {
        const j = JSON.parse(trimmed);
        if (Array.isArray(j)) parsed = j;
      } catch (_) {}
    }
    if (!parsed.length) {
      parsed = trimmed.split(',').map((part) => {
        const [u, p] = part.split(':').map((s) => s.trim());
        return {
          unit: u,
          price: p && Number.isFinite(Number(p)) ? Number(p) : basePrice
        };
      });
    }
  }

  const clean = [];
  const seen = new Set();

  for (const item of parsed) {
    if (!item) continue;
    const unitName =
      typeof item === 'string'
        ? item.trim()
        : String(item.unit || item.name || item.label || '').trim();
    if (!unitName) continue;
    const key = unitName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const itemPrice =
      typeof item === 'object' && item.price !== undefined && item.price !== ''
        ? Math.max(0, Math.round(Number(item.price) || 0))
        : basePrice;

    const hasExplicitFactor =
      typeof item === 'object' && item.conversionFactor !== undefined && item.conversionFactor !== '';
    const rawFactor = hasExplicitFactor
      ? Number(item.conversionFactor)
      : existingFactorByUnit.get(key) || 1;
    const conversionFactor =
      Number.isFinite(rawFactor) && rawFactor > 0
        ? Math.max(0.0001, roundDecimal(rawFactor, 4))
        : 1;

    clean.push({
      unit: unitName,
      price: itemPrice,
      conversionFactor,
      note: typeof item === 'object' && item.note ? String(item.note).trim() : ''
    });
  }

  if (!seen.has(baseUnit.toLowerCase())) {
    clean.unshift({ unit: baseUnit, price: basePrice, conversionFactor: 1, note: '' });
  }

  return clean;
}

function normalizeProductInput(input, shopId, shopCategory, existingProduct = null) {
  const now = new Date().toISOString();
  const base = existingProduct || {};

  const name =
    input.name !== undefined ? String(input.name).trim() : String(base.name || '').trim();
  const unit =
    input.unit !== undefined
      ? String(input.unit).trim() || 'Sản phẩm'
      : String(base.unit || 'Sản phẩm');
  const price =
    input.price !== undefined
      ? Math.max(0, Math.round(Number(input.price) || 0))
      : Math.max(0, Math.round(Number(base.price) || 0));

  const wholesalePrice =
    input.wholesalePrice !== undefined
      ? input.wholesalePrice === '' || input.wholesalePrice === null
        ? null
        : Math.max(0, Math.round(Number(input.wholesalePrice) || 0))
      : base.wholesalePrice !== undefined
        ? base.wholesalePrice
        : null;

  const wholesaleMinQty =
    input.wholesaleMinQty !== undefined
      ? input.wholesaleMinQty === '' || input.wholesaleMinQty === null
        ? null
        : Math.max(1, Math.round(Number(input.wholesaleMinQty) || 1))
      : base.wholesaleMinQty !== undefined
        ? base.wholesaleMinQty
        : null;

  const stockQty =
    input.stockQty !== undefined && input.stockQty !== ''
      ? Math.max(0, roundDecimal(Number(input.stockQty) || 0, 4))
      : base.stockQty !== undefined
        ? Math.max(0, roundDecimal(Number(base.stockQty) || 0, 4))
        : 0;

  let inStock;
  if (input.inStock !== undefined) {
    if (typeof input.inStock === 'string') {
      inStock = input.inStock !== 'false' && input.inStock !== '0';
    } else {
      inStock = Boolean(input.inStock);
    }
  } else if (base.inStock !== undefined) {
    inStock = Boolean(base.inStock);
  } else {
    inStock = stockQty > 0;
  }
  // a product with nothing left cannot be offered as available, whichever route wrote it
  if (stockQty <= 0) inStock = false;

  const keywords =
    input.keywords !== undefined
      ? formatKeywordsString(input.keywords)
      : formatKeywordsString(base.keywords);

  const unitOptions =
    input.unitOptions !== undefined
      ? normalizeUnitOptions(input.unitOptions, unit, price, base.unitOptions)
      : normalizeUnitOptions(base.unitOptions, unit, price, base.unitOptions);

  const skuRaw =
    input.sku !== undefined ? String(input.sku).trim() : String(base.sku || '').trim();
  const sku =
    skuRaw ||
    `SKU-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const priceChanged =
    !existingProduct ||
    price !== Math.round(Number(base.price) || 0) ||
    JSON.stringify(unitOptions || []) !== JSON.stringify(base.unitOptions || []) ||
    (wholesalePrice || null) !== (base.wholesalePrice || null) ||
    (wholesaleMinQty || null) !== (base.wholesaleMinQty || null);
  // the server keeps the price clock: a client cannot set it
  const priceUpdatedAt =
    priceChanged
        ? now
        : base.priceUpdatedAt || base.updatedAt || base.createdAt || now;

  return {
    id: base.id || generateId('prod'),
    shopId,
    sku,
    templateId:
      input.templateId !== undefined ? String(input.templateId || '').trim() : String(base.templateId || ''),
    name,
    keywords,
    keywordList: parseKeywordList(keywords),
    category:
      input.category !== undefined && String(input.category).trim()
        ? String(input.category).trim()
        : base.category || shopCategory || 'tap_hoa',
    customCategoryId:
      input.customCategoryId !== undefined
        ? String(input.customCategoryId || '').trim()
        : String(base.customCategoryId || ''),
    customCategoryName:
      input.customCategoryName !== undefined
        ? String(input.customCategoryName || '').trim()
        : String(base.customCategoryName || ''),
    origin:
      input.origin !== undefined ? String(input.origin || '').trim() : String(base.origin || ''),
    storageType:
      input.storageType !== undefined
        ? String(input.storageType || '').trim()
        : String(base.storageType || ''),
    brand:
      input.brand !== undefined ? String(input.brand).trim() : String(base.brand || ''),
    unit,
    baseUnit:
      input.baseUnit !== undefined && String(input.baseUnit).trim()
        ? String(input.baseUnit).trim()
        : base.baseUnit || unit,
    unitOptions,
    price,
    wholesalePrice,
    wholesaleMinQty,
    stockQty,
    inStock,
    imageUrl:
      input.imageUrl !== undefined
        ? String(input.imageUrl).trim()
        : String(base.imageUrl || ''),
    spec:
      input.spec !== undefined ? String(input.spec).trim() : String(base.spec || ''),
    deliveryNote:
      input.deliveryNote !== undefined
        ? String(input.deliveryNote).trim()
        : String(base.deliveryNote || ''),
    warrantyMonths: (() => {
      const rawW =
        input.warrantyMonths !== undefined && input.warrantyMonths !== ''
          ? Number(input.warrantyMonths)
          : Number(base.warrantyMonths || 0);
      if (!Number.isFinite(rawW) || rawW <= 0) return 0;
      return Math.min(60, Math.max(0, Math.round(rawW)));
    })(),
    warrantyTerms:
      input.warrantyTerms !== undefined
        ? String(input.warrantyTerms || '').trim()
        : String(base.warrantyTerms || ''),
    returnPolicyType: (() => {
      const rawT = String(
        input.returnPolicyType !== undefined ? input.returnPolicyType : base.returnPolicyType || 'NONE'
      )
        .trim()
        .toUpperCase();
      return ['NONE', 'DEFECT', 'EXCHANGE'].includes(rawT) ? rawT : 'NONE';
    })(),
    returnDays: (() => {
      const resolvedType = (() => {
        const rawT = String(
          input.returnPolicyType !== undefined ? input.returnPolicyType : base.returnPolicyType || 'NONE'
        )
          .trim()
          .toUpperCase();
        return ['NONE', 'DEFECT', 'EXCHANGE'].includes(rawT) ? rawT : 'NONE';
      })();
      if (resolvedType === 'NONE') return 0;
      const rawD =
        input.returnDays !== undefined && input.returnDays !== ''
          ? Number(input.returnDays)
          : Number(base.returnDays || 0);
      if (!Number.isFinite(rawD) || rawD <= 0) return 0;
      return Math.min(365, Math.max(0, Math.round(rawD)));
    })(),
    returnPolicyText:
      input.returnPolicyText !== undefined
        ? String(input.returnPolicyText || '').trim()
        : String(base.returnPolicyText || ''),
    prizePolicy: require('./promo').normalizePrizePolicy(input.prizePolicy, base.prizePolicy || null),
    priceUpdatedAt,
    createdAt: base.createdAt || now,
    updatedAt: now
  };
}

function normalizeBankFields(input, existing = {}) {
  const rawBin = input.bankBin !== undefined ? String(input.bankBin).trim() : existing.bankBin;
  const rawShort =
    input.bankShortName !== undefined
      ? String(input.bankShortName).trim()
      : existing.bankShortName;

  const hasExplicitBin = input.bankBin !== undefined && String(input.bankBin).trim() !== '';
  const matched = hasExplicitBin ? findBank(rawBin) : findBank(rawBin) || findBank(rawShort);
  // no default bank: a shop without a known bank simply has no QR
  const bankBin = matched ? matched.bin : rawBin || '';
  const bankShortName = matched ? matched.shortName : rawShort || '';
  const bankAccountNo =
    input.bankAccountNo !== undefined
      ? String(input.bankAccountNo).replace(/\s+/g, '')
      : String(existing.bankAccountNo || '');
  const rawAccName =
    input.bankAccountName !== undefined
      ? String(input.bankAccountName).trim()
      : String(existing.bankAccountName || input.ownerName || existing.ownerName || '');
  const bankAccountName = rawAccName ? toUpperAsciiName(rawAccName) : '';

  return {
    bankBin,
    bankShortName,
    bankAccountNo,
    bankAccountName
  };
}

function isShopPubliclyVisible(shop) {
  if (!shop) return false;
  if (shop.active === false || shop.isMember === false) return false;
  if (!isDevMode() && shop.isDemo) return false;
  const status = shop.verificationStatus || 'approved';
  return status === 'approved';
}

function enrichProductFreshness(product) {
  if (!product) return product;
  const updatedIso = product.priceUpdatedAt || product.updatedAt || product.createdAt;
  let priceAgeDays = 0;
  if (updatedIso) {
    const ms = Date.now() - new Date(updatedIso).getTime();
    if (Number.isFinite(ms) && ms > 0) {
      priceAgeDays = Math.floor(ms / (24 * 60 * 60 * 1000));
    }
  }
  return {
    ...product,
    priceUpdatedAt: updatedIso || null,
    priceAgeDays,
    isPriceStale: priceAgeDays > 7
  };
}

const PUBLIC_SHOP_FIELDS = [
  'id', 'shopName', 'ownerName', 'phone', 'email', 'category', 'description', 'address', 'commune', 'communeOld',
  'lat', 'lng', 'openHours', 'deliveryRadiusKm', 'baseShipFee', 'shipFeePerKm', 'freeShipMinOrder',
  'bankBin', 'bankShortName', 'bankAccountNo', 'bankAccountName', 'zaloPhone', 'showPhone', 'showZalo',
  'shippingMode', 'shippingFee', 'landmark', 'customCategories', 'isDemo', 'verificationStatus', 'active', 'errand'
];

function formatShopPublic(shop, allProducts = [], options = {}) {
  const {
    refLat = CENTER.lat,
    refLng = CENTER.lng,
    includeProducts = false,
    includeInactiveProducts = false
  } = options;

  const { passwordHash, demoPasswordHint, tokenVersion: _tv, ...rawSafe } = shop;
  const safeShop = includeInactiveProducts
    ? rawSafe
    : (() => {
        // customers get only the listed fields: anything added to the shop record later stays private until it is listed here
        const pubOnly = {};
        for (const k of PUBLIC_SHOP_FIELDS) if (rawSafe[k] !== undefined) pubOnly[k] = rawSafe[k];
        return {
          ...pubOnly,
          bankAccountNo: maskBankAccountPublic(pubOnly.bankAccountNo)
        };
      })();
  const cat = findCategory(safeShop.category);
  const bank = findBank(safeShop.bankBin) || findBank(safeShop.bankShortName);

  const shopProducts = allProducts
    .filter((p) => p.shopId === safeShop.id)
    .map(enrichProductFreshness);
  const visibleProducts = includeInactiveProducts
    ? shopProducts
    : shopProducts.filter((p) => p.inStock !== false);

  const distanceFromCenterKm = roundKm(
    haversineKm(CENTER.lat, CENTER.lng, safeShop.lat, safeShop.lng)
  );
  const exactRefDist = haversineKm(refLat, refLng, safeShop.lat, safeShop.lng);
  const distanceKm = roundKm(exactRefDist);
  const shippingInfo = computeShipping(safeShop, exactRefDist);

  const sampleTags = shopProducts.slice(0, 6).map((p) => p.name);
  const verificationStatus = safeShop.verificationStatus || 'approved';

  const showPhone = parseBool(safeShop.showPhone, true);
  const explicitZalo = String(safeShop.zaloPhone || '').replace(/[^\d]/g, '');
  const resolvedZaloPhone = explicitZalo || (showPhone ? String(safeShop.phone || '').replace(/[^\d]/g, '') : '');
  const showZalo = parseBool(safeShop.showZalo, true) && Boolean(resolvedZaloPhone);
  const exposeContacts = Boolean(options.includeSensitive || options.includeInactiveProducts);
  const publicPhone = showPhone || exposeContacts ? safeShop.phone : '';
  const publicZaloPhone = showZalo || exposeContacts ? resolvedZaloPhone : '';
  const zaloUrl = showZalo ? `https://zalo.me/${resolvedZaloPhone}` : '';

  const result = {
    ...safeShop,
    name: safeShop.shopName, // helpful alias for map popups/cards
    phone: publicPhone,
    zaloPhone: publicZaloPhone,
    showPhone,
    showZalo,
    zaloUrl,
    shippingMode: shippingInfo.shippingMode,
    shippingFee: shippingInfo.estimatedShipFee,
    landmark: safeShop.landmark || '',
    customCategories: Array.isArray(safeShop.customCategories) ? safeShop.customCategories : [],
    isMember: true,
    verificationStatus,
    verifiedMember: verificationStatus === 'approved',
    isDemo: Boolean(safeShop.isDemo),
    active: safeShop.active !== false,
    categoryName: cat ? cat.name : safeShop.category,
    categoryShortName: cat ? cat.shortName : safeShop.category,
    categoryIcon: cat ? cat.icon : '🏪',
    categoryColor: cat ? cat.color : '#0284c7',
    bankName: bank ? bank.name : safeShop.bankShortName,
    distanceFromCenterKm,
    withinCoverage: distanceFromCenterKm <= MAX_RADIUS_KM,
    distanceKm,
    estimatedShipFee: shippingInfo.estimatedShipFee,
    canDeliverToCustomer: shippingInfo.canDeliverToCustomer,
    productCount: shopProducts.length,
    inStockCount: shopProducts.filter((p) => p.inStock !== false && Number(p.stockQty) > 0)
      .length,
    sampleTags,
    googleMapsUrl: buildGoogleMapsUrl(safeShop.lat, safeShop.lng)
  };

  const promo = require('./promo');
  result.loyalty = promo.publicLoyalty(shop);
  result.vouchers = dbCache ? promo.listPublicVouchers(dbCache, shop.id) : [];

  if (includeProducts) {
    result.products = visibleProducts;
  }

  return result;
}

module.exports = {
  DATA_DIR,
  DB_PATH,
  loadDb,
  invalidateDbCache,
  saveDb,
  resetDbFromSeed,
  getAuthSecret,
  generateId,
  generateOrderCode,
  normalizeUnitOptions,
  normalizeProductInput,
  normalizeBankFields,
  parseBool,
  isShopPubliclyVisible,
  enrichProductFreshness,
  formatShopPublic
};
