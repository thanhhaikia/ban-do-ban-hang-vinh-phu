'use strict';

/**
 * V4.4 promotions: shop vouchers (incl. holiday events), loyalty points ledger
 * and prize-redemption policies. All amounts are computed on the server.
 */
const crypto = require('crypto');
const { normalizePhone } = require('./utils/auth');
const { generateId } = require('./store');

const VOUCHER_TYPES = ['PERCENT', 'FIXED_AMOUNT', 'FREE_SHIPPING'];
const VN_OFFSET = '+07:00';

// Lunar-calendar dates must be listed per year (first day of Tet / Mid-Autumn).
const TET_DATES = { 2026: '02-17', 2027: '02-06', 2028: '01-26', 2029: '02-13', 2030: '02-03' };
const MID_AUTUMN_DATES = { 2026: '09-25', 2027: '09-15', 2028: '10-03', 2029: '09-22', 2030: '09-12' };

const EVENT_TYPES = [
  { id: 'NONE', name: 'Khuyến mãi thường', icon: '🏷️' },
  { id: 'TET', name: 'Tết Nguyên Đán', icon: '🧧', codePrefix: 'TET', daysBefore: 14, daysAfter: 6 },
  { id: 'NEW_YEAR', name: 'Tết Dương lịch 1/1', icon: '🎆', codePrefix: 'NEWYEAR', monthDay: '01-01', daysBefore: 3, daysAfter: 1 },
  { id: 'VALENTINE', name: 'Valentine 14/2', icon: '💝', codePrefix: 'LOVE142', monthDay: '02-14', daysBefore: 3, daysAfter: 0 },
  { id: 'WOMEN_DAY', name: 'Quốc tế Phụ nữ 8/3', icon: '🌷', codePrefix: 'MUNG83', monthDay: '03-08', daysBefore: 3, daysAfter: 0 },
  { id: 'MID_AUTUMN', name: 'Tết Trung thu', icon: '🏮', codePrefix: 'TRUNGTHU', daysBefore: 7, daysAfter: 0 },
  { id: 'VN_WOMEN_DAY', name: 'Phụ nữ Việt Nam 20/10', icon: '💐', codePrefix: 'MUNG2010', monthDay: '10-20', daysBefore: 3, daysAfter: 0 },
  { id: 'SALE_1212', name: 'Sale 12/12', icon: '🛍️', codePrefix: 'SALE1212', monthDay: '12-12', daysBefore: 2, daysAfter: 0 },
  { id: 'NOEL', name: 'Giáng sinh 24-25/12', icon: '🎄', codePrefix: 'NOEL', monthDay: '12-25', daysBefore: 7, daysAfter: 0 },
  { id: 'SHOP_BIRTHDAY', name: 'Sinh nhật / khai trương shop', icon: '🎉', codePrefix: 'SINHNHAT' }
];

function findEvent(id) {
  return EVENT_TYPES.find((e) => e.id === String(id || '').toUpperCase()) || null;
}

function vnDateString(date) {
  // YYYY-MM-DD of an instant in Asia/Ho_Chi_Minh (fixed UTC+7, no DST)
  return new Date(date.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function shiftDay(ymd, days) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Next occurrence (suggested start/end, Vietnam time) of each holiday for the "create event voucher" form
function buildEventTemplates(now = new Date()) {
  const today = vnDateString(now);
  const year = Number(today.slice(0, 4));
  return EVENT_TYPES.map((ev) => {
    let eventDay = null;
    for (const y of [year, year + 1]) {
      let md = ev.monthDay;
      if (ev.id === 'TET') md = TET_DATES[y];
      if (ev.id === 'MID_AUTUMN') md = MID_AUTUMN_DATES[y];
      if (!md) continue;
      const candidate = `${y}-${md}`;
      if (shiftDay(candidate, ev.daysAfter || 0) >= today) {
        eventDay = candidate;
        break;
      }
    }
    if (!eventDay) return { id: ev.id, name: ev.name, icon: ev.icon, codePrefix: ev.codePrefix || '' };
    return {
      id: ev.id,
      name: ev.name,
      icon: ev.icon,
      codePrefix: ev.codePrefix || '',
      eventDay,
      suggestedStartAt: `${shiftDay(eventDay, -(ev.daysBefore || 0))}T00:00:00${VN_OFFSET}`,
      suggestedEndAt: `${shiftDay(eventDay, ev.daysAfter || 0)}T23:59:59${VN_OFFSET}`
    };
  });
}

function cleanText(val, maxLen) {
  return String(val === undefined || val === null ? '' : val)
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function toInt(val, fallback = 0) {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function parseInstant(val) {
  if (val === undefined || val === null || val === '') return null;
  let s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += `T00:00:00${VN_OFFSET}`;
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) s += VN_OFFSET;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ----------------------------------------------------------------------------
// Vouchers
// ----------------------------------------------------------------------------
function normalizeVoucherInput(input, shopId, existing = null) {
  const base = existing || {};
  const pick = (k) => (input[k] !== undefined ? input[k] : base[k]);

  const code = String(pick('code') || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,20}$/.test(code)) {
    return { error: 'Mã voucher gồm 4-20 ký tự chữ in hoa không dấu hoặc số (VD: TET2027).', code: 'INVALID_VOUCHER_CODE' };
  }
  const type = String(pick('type') || '').trim().toUpperCase();
  if (!VOUCHER_TYPES.includes(type)) {
    return { error: 'Loại voucher không hợp lệ (PERCENT, FIXED_AMOUNT hoặc FREE_SHIPPING).', code: 'INVALID_VOUCHER_TYPE' };
  }
  let value = toInt(pick('value'));
  if (type === 'PERCENT' && (value < 1 || value > 90)) {
    return { error: 'Voucher giảm theo % phải từ 1% đến 90%.', code: 'INVALID_VOUCHER_VALUE' };
  }
  if (type === 'FIXED_AMOUNT' && (value < 1000 || value > 50000000)) {
    return { error: 'Voucher giảm tiền phải từ 1.000đ đến 50.000.000đ.', code: 'INVALID_VOUCHER_VALUE' };
  }
  if (type === 'FREE_SHIPPING') value = 0;

  const minOrder = Math.max(0, toInt(pick('minOrder')));
  const maxDiscount = type === 'PERCENT' ? Math.max(0, toInt(pick('maxDiscount'))) : 0;
  const totalLimit = Math.max(0, toInt(pick('totalLimit')));
  const perCustomerLimit = Math.max(1, toInt(pick('perCustomerLimit'), 1) || 1);

  const startAt = parseInstant(pick('startAt')) || new Date().toISOString();
  const endAt = parseInstant(pick('endAt'));
  if (!endAt) {
    return { error: 'Vui lòng chọn ngày kết thúc voucher.', code: 'INVALID_VOUCHER_PERIOD' };
  }
  if (endAt <= startAt) {
    return { error: 'Ngày kết thúc voucher phải sau ngày bắt đầu.', code: 'INVALID_VOUCHER_PERIOD' };
  }
  const ev = findEvent(pick('eventType')) || findEvent('NONE');
  const statusRaw = String(pick('status') || 'ACTIVE').toUpperCase();
  const now = new Date().toISOString();

  return {
    voucher: {
      id: base.id || generateId('vch'),
      shopId,
      code,
      title: cleanText(pick('title'), 80) || (ev.id !== 'NONE' ? `Ưu đãi ${ev.name}` : `Voucher ${code}`),
      type,
      value,
      minOrder,
      maxDiscount,
      totalLimit,
      perCustomerLimit,
      startAt,
      endAt,
      eventType: ev.id,
      isPublic: pick('isPublic') === undefined ? true : !(pick('isPublic') === false || pick('isPublic') === 'false'),
      status: statusRaw === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
      createdAt: base.createdAt || now,
      updatedAt: now
    }
  };
}

function voucherUsedCount(db, voucherId, phone) {
  return (db.voucherRedemptions || []).filter(
    (r) => r.voucherId === voucherId && r.status === 'APPLIED' && (!phone || r.customerPhone === phone)
  ).length;
}

function voucherWindowState(v, nowIso = new Date().toISOString()) {
  if (v.status !== 'ACTIVE') return 'PAUSED';
  if (nowIso < v.startAt) return 'UPCOMING';
  if (nowIso > v.endAt) return 'EXPIRED';
  return 'RUNNING';
}

function describeVoucher(v) {
  if (v.type === 'PERCENT') {
    return `Giảm ${v.value}%${v.maxDiscount ? ` (tối đa ${v.maxDiscount.toLocaleString('vi-VN')}đ)` : ''}`;
  }
  if (v.type === 'FIXED_AMOUNT') return `Giảm ${v.value.toLocaleString('vi-VN')}đ`;
  return 'Miễn phí vận chuyển';
}

function formatVoucherPublic(db, v) {
  const ev = findEvent(v.eventType) || findEvent('NONE');
  const used = voucherUsedCount(db, v.id);
  return {
    id: v.id,
    shopId: v.shopId,
    code: v.code,
    title: v.title,
    type: v.type,
    value: v.value,
    minOrder: v.minOrder,
    maxDiscount: v.maxDiscount,
    perCustomerLimit: v.perCustomerLimit,
    startAt: v.startAt,
    endAt: v.endAt,
    eventType: ev.id,
    eventName: ev.name,
    eventIcon: ev.icon,
    summary: describeVoucher(v),
    remaining: v.totalLimit > 0 ? Math.max(0, v.totalLimit - used) : null,
    state: voucherWindowState(v)
  };
}

function listPublicVouchers(db, shopId) {
  return (db.vouchers || [])
    .filter((v) => v.shopId === shopId && v.isPublic !== false)
    .filter((v) => ['RUNNING', 'UPCOMING'].includes(voucherWindowState(v)))
    .map((v) => formatVoucherPublic(db, v))
    .filter((v) => v.remaining === null || v.remaining > 0);
}

// ----------------------------------------------------------------------------
// Loyalty points (per shop + customer phone, append-only ledger)
// ----------------------------------------------------------------------------
function normalizeLoyaltyConfig(input, existing = {}) {
  const base = existing || {};
  const pick = (k, d) => (input && input[k] !== undefined && input[k] !== '' ? input[k] : base[k] !== undefined ? base[k] : d);
  const enabledRaw = pick('enabled', false);
  return {
    enabled: enabledRaw === true || enabledRaw === 'true' || enabledRaw === 1 || enabledRaw === '1',
    earnPerVnd: Math.min(10000000, Math.max(1000, toInt(pick('earnPerVnd', 10000), 10000))),
    pointValueVnd: Math.min(100000, Math.max(1, toInt(pick('pointValueVnd', 100), 100))),
    minRedeemPoints: Math.min(100000, Math.max(1, toInt(pick('minRedeemPoints', 10), 10))),
    maxRedeemPercent: Math.min(100, Math.max(1, toInt(pick('maxRedeemPercent', 30), 30)))
  };
}

function publicLoyalty(shop) {
  const cfg = normalizeLoyaltyConfig({}, shop.loyalty || {});
  return cfg.enabled ? cfg : { enabled: false };
}

// Spendable points: points earned on orders placed without an OTP-verified phone stay "pending"
// (the phone owner never proved it) and are not spendable until reconciled.
const ORDER_POINT_TYPES = ['EARN', 'REFUND_REVERSAL', 'PAYMENT_REVOKED', 'POINTS_RESTORED'];
const isPendingEarn = (e) => (e.type === 'EARN' && e.verified !== true) || (ORDER_POINT_TYPES.includes(e.type) && e.type !== 'EARN' && e.verified === false);
function pointsBalance(db, shopId, phone) {
  return (db.pointsLedger || [])
    .filter((e) => e.shopId === shopId && e.customerPhone === phone && !isPendingEarn(e))
    .reduce((sum, e) => sum + (Number(e.points) || 0), 0);
}
function pendingPoints(db, shopId, phone) {
  return (db.pointsLedger || [])
    .filter((e) => e.shopId === shopId && e.customerPhone === phone && isPendingEarn(e))
    .reduce((sum, e) => sum + (Number(e.points) || 0), 0);
}

function addLedgerEntry(db, entry) {
  db.pointsLedger = Array.isArray(db.pointsLedger) ? db.pointsLedger : [];
  // eventKey makes every ledger movement happen at most once
  if (db.pointsLedger.some((e) => e.eventKey === entry.eventKey)) return null;
  const row = { id: generateId('pts'), createdAt: new Date().toISOString(), ...entry };
  db.pointsLedger.push(row);
  return row;
}

function hashPrizeCode(shopId, code) {
  const key = process.env.PRIZE_CODE_KEY || process.env.AUTH_SECRET || 'siri-nono-prize';
  return crypto.createHmac('sha256', key).update(`${shopId}:${String(code).toUpperCase()}`).digest('hex');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

// A phone number alone is not proof of ownership: the points wallet is unlocked with the
// secret tracking token of an earlier order of the same phone at the same shop.
function verifyLoyaltyProof(db, shopId, phone, proof) {
  if (Array.isArray(proof)) return proof.slice(0, 10).some((p) => verifyLoyaltyProof(db, shopId, phone, p));
  if (!proof || !proof.orderCode || !proof.trackingToken) return false;
  const code = String(proof.orderCode).trim().toLowerCase();
  const order = (db.orders || []).find((o) => String(o.orderCode || '').toLowerCase() === code);
  if (!order || order.shopId !== shopId) return false;
  if (normalizePhone(order.customerPhone) !== phone) return false;
  // Only an order that was actually handed over and paid proves the phone belongs to the
  // requester; a fresh order typed with someone else's phone must not open their wallet.
  if (order.status !== 'COMPLETED' || order.paymentStatus !== 'PAID') return false;
  // an expired tracking token no longer opens the points wallet either (phone OTP still does)
  if (!require('./utils/tracking').trackingLive(order)) return false;
  return safeEqual(proof.trackingToken, order.trackingToken);
}

// ----------------------------------------------------------------------------
// Checkout pricing: goods -> voucher -> points -> shipping -> total
// ----------------------------------------------------------------------------
function fail(status, error, code) {
  return { fail: { status, body: { error, code } } };
}

function applyPromotions(db, shop, { subtotal, baseShippingFee, customerPhone, voucherCode, redeemPoints, phoneVerified }) {
  const phone = normalizePhone(customerPhone);
  const nowIso = new Date().toISOString();
  let voucher = null;
  let voucherDiscount = 0;
  let shippingDiscount = 0;

  const codeInput = String(voucherCode || '').trim().toUpperCase();
  if (codeInput) {
    voucher = (db.vouchers || []).find((v) => v.shopId === shop.id && v.code === codeInput);
    if (!voucher) return fail(400, `Mã voucher "${codeInput}" không tồn tại ở cửa hàng này.`, 'VOUCHER_NOT_FOUND');
    const state = voucherWindowState(voucher, nowIso);
    if (state === 'PAUSED') return fail(400, 'Voucher đang tạm ngưng.', 'VOUCHER_PAUSED');
    if (state === 'UPCOMING') return fail(400, 'Voucher chưa đến thời gian áp dụng.', 'VOUCHER_NOT_STARTED');
    if (state === 'EXPIRED') return fail(400, 'Voucher đã hết hạn.', 'VOUCHER_EXPIRED');
    if (subtotal < voucher.minOrder) {
      return fail(400, `Đơn hàng chưa đạt mức tối thiểu ${voucher.minOrder.toLocaleString('vi-VN')}đ để dùng voucher này.`, 'VOUCHER_MIN_ORDER');
    }
    if (voucher.totalLimit > 0 && voucherUsedCount(db, voucher.id) >= voucher.totalLimit) {
      return fail(400, 'Voucher đã hết lượt sử dụng.', 'VOUCHER_SOLD_OUT');
    }
    if (!phone) return fail(400, 'Vui lòng nhập số điện thoại để dùng voucher.', 'VOUCHER_PHONE_REQUIRED');
    if (voucherUsedCount(db, voucher.id, phone) >= voucher.perCustomerLimit) {
      return fail(400, 'Số điện thoại này đã dùng hết lượt của voucher.', 'VOUCHER_CUSTOMER_LIMIT');
    }
    if (voucher.type === 'PERCENT') {
      voucherDiscount = Math.floor((subtotal * voucher.value) / 100);
      if (voucher.maxDiscount > 0) voucherDiscount = Math.min(voucherDiscount, voucher.maxDiscount);
    } else if (voucher.type === 'FIXED_AMOUNT') {
      voucherDiscount = voucher.value;
    } else {
      shippingDiscount = baseShippingFee;
    }
    voucherDiscount = Math.max(0, Math.min(voucherDiscount, subtotal));
  }

  const loyalty = normalizeLoyaltyConfig({}, shop.loyalty || {});
  const goodsAfterVoucher = subtotal - voucherDiscount;
  let pointsRedeemed = 0;
  let pointsDiscount = 0;
  const wantPoints = toInt(redeemPoints);
  if (wantPoints < 0) return fail(400, 'Số điểm đổi không hợp lệ.', 'INVALID_REDEEM_POINTS');
  if (wantPoints > 0) {
    if (!loyalty.enabled) return fail(400, 'Cửa hàng chưa bật chương trình tích điểm.', 'LOYALTY_DISABLED');
    // spending points requires an SMS-verified phone session for this exact phone (V4.6)
    if (!phoneVerified) {
      return fail(403, 'Cần xác minh số điện thoại bằng mã OTP trước khi dùng điểm.', 'PHONE_OTP_REQUIRED');
    }
    if (wantPoints < loyalty.minRedeemPoints) {
      return fail(400, `Cần đổi tối thiểu ${loyalty.minRedeemPoints} điểm mỗi lần.`, 'LOYALTY_MIN_REDEEM');
    }
    const balance = pointsBalance(db, shop.id, phone);
    if (wantPoints > balance) {
      return fail(400, `Bạn chỉ có ${balance} điểm tại cửa hàng này.`, 'LOYALTY_INSUFFICIENT_POINTS');
    }
    const maxDiscountByPolicy = Math.floor((goodsAfterVoucher * loyalty.maxRedeemPercent) / 100);
    const maxPoints = Math.floor(maxDiscountByPolicy / loyalty.pointValueVnd);
    if (wantPoints > maxPoints) {
      return fail(400, `Đơn này chỉ được dùng tối đa ${maxPoints} điểm (${loyalty.maxRedeemPercent}% tiền hàng).`, 'LOYALTY_MAX_REDEEM');
    }
    pointsRedeemed = wantPoints;
    pointsDiscount = wantPoints * loyalty.pointValueVnd;
  }

  const shippingFee = Math.max(0, baseShippingFee - shippingDiscount);
  const payableGoods = Math.max(0, goodsAfterVoucher - pointsDiscount);
  const totalAmount = payableGoods + shippingFee;
  const pointsToEarn =
    loyalty.enabled && phone && phone !== normalizePhone(shop.phone) ? Math.floor(payableGoods / loyalty.earnPerVnd) : 0;

  return {
    voucher,
    voucherSnapshot: voucher
      ? {
          id: voucher.id,
          code: voucher.code,
          title: voucher.title,
          type: voucher.type,
          value: voucher.value,
          minOrder: voucher.minOrder,
          maxDiscount: voucher.maxDiscount,
          eventType: voucher.eventType,
          summary: describeVoucher(voucher)
        }
      : null,
    voucherDiscount,
    shippingDiscount,
    pointsRedeemed,
    pointsDiscount,
    pointsToEarn,
    loyaltySnapshot: loyalty.enabled ? loyalty : null,
    shippingFee,
    totalAmount
  };
}

// Persist voucher use + points hold for a freshly created order (same save as the order itself)
function commitPromotions(db, order, promo) {
  if (promo.voucher) {
    db.voucherRedemptions = Array.isArray(db.voucherRedemptions) ? db.voucherRedemptions : [];
    db.voucherRedemptions.push({
      id: generateId('vrd'),
      voucherId: promo.voucher.id,
      voucherCode: promo.voucher.code,
      shopId: order.shopId,
      orderId: order.id,
      orderCode: order.orderCode,
      customerPhone: normalizePhone(order.customerPhone),
      discountAmount: promo.voucherDiscount + promo.shippingDiscount,
      status: 'APPLIED',
      createdAt: order.createdAt
    });
  }
  if (promo.pointsRedeemed > 0) {
    addLedgerEntry(db, {
      shopId: order.shopId,
      customerPhone: normalizePhone(order.customerPhone),
      orderId: order.id,
      orderCode: order.orderCode,
      type: 'REDEEM',
      points: -promo.pointsRedeemed,
      eventKey: `REDEEM:${order.id}`
    });
  }
}

// Order cancelled: give the voucher slot and the redeemed points back exactly once
function releasePromotions(db, order) {
  for (const r of db.voucherRedemptions || []) {
    if (r.orderId === order.id && r.status === 'APPLIED') {
      r.status = 'RELEASED';
      r.releasedAt = new Date().toISOString();
    }
  }
  if (Number(order.pointsRedeemed) > 0) {
    addLedgerEntry(db, {
      shopId: order.shopId,
      customerPhone: normalizePhone(order.customerPhone),
      orderId: order.id,
      orderCode: order.orderCode,
      type: 'REFUND',
      points: Number(order.pointsRedeemed),
      eventKey: `REFUND:${order.id}`
    });
  }
}

// Order completed: credit the points promised at checkout exactly once
// Points an order deserves right now: only once completed and paid (kept money); refunds of goods
// reduce them in proportion, refunding an overpayment does not
function entitledPoints(order) {
  const total = Number(order.totalAmount) || 0;
  // REFUNDED = everything (received or goods) went back: no points
  if (order.status !== 'COMPLETED' || order.paymentStatus !== 'PAID' || total <= 0) return 0;
  // each refund row records its goods part (older rows without it count fully as goods)
  const goodsRefunded = (order.refunds || []).reduce((s, r) => s + (Number.isSafeInteger(r.goodsAmount) ? r.goodsAmount : Number(r.amount) || 0), 0);
  return Math.floor(((Number(order.pointsToEarn) || 0) * Math.max(0, total - goodsRefunded)) / total);
}

// Bring the order's net points (EARN + every later adjustment) to entitledPoints(); returns the change
function syncOrderPoints(db, order, eventKey) {
  const ledger = db.pointsLedger || [];
  const earn = ledger.find((e) => e.eventKey === `EARN:${order.id}`);
  if (!earn) return 0;
  const net = ledger.filter((e) => e.orderId === order.id && ORDER_POINT_TYPES.includes(e.type)).reduce((s, e) => s + (Number(e.points) || 0), 0);
  const delta = entitledPoints(order) - net;
  if (!delta) return 0;
  const type = delta > 0 ? 'POINTS_RESTORED' : ['PAID', 'REFUNDED'].includes(order.paymentStatus) ? 'REFUND_REVERSAL' : 'PAYMENT_REVOKED';
  const row = addLedgerEntry(db, { shopId: earn.shopId, customerPhone: earn.customerPhone, orderId: order.id, orderCode: order.orderCode, type, points: delta, verified: earn.verified === true, eventKey });
  if (!row) return 0;
  order.pointsEarned = Math.max(0, net + delta);
  return delta;
}

function earnPointsForOrder(db, order) {
  if (order.status !== 'COMPLETED' || order.paymentStatus !== 'PAID') return null;
  if ((db.pointsLedger || []).some((e) => e.eventKey === `EARN:${order.id}`)) return null;
  const pts = entitledPoints(order);
  if (pts <= 0) return null;
  const row = addLedgerEntry(db, {
    shopId: order.shopId,
    customerPhone: normalizePhone(order.customerPhone),
    orderId: order.id,
    orderCode: order.orderCode,
    type: 'EARN',
    points: pts,
    verified: order.phoneVerified === true,
    eventKey: `EARN:${order.id}`
  });
  if (row) order.pointsEarned = pts;
  return row;
}

// ----------------------------------------------------------------------------
// Prize policy on products + prize claims
// ----------------------------------------------------------------------------
function normalizePrizePolicy(input, existing = null) {
  if (input === undefined) return existing || null;
  if (!input || input.hasPrize === false || input.hasPrize === 'false') return null;
  const programName = cleanText(input.programName, 100);
  const prizeDescription = cleanText(input.prizeDescription, 300);
  if (!programName && !prizeDescription) return null;
  const validUntil = parseInstant(
    /^\d{4}-\d{2}-\d{2}$/.test(String(input.validUntil || '')) ? `${input.validUntil}T23:59:59` : input.validUntil
  );
  return {
    hasPrize: true,
    programName: programName || 'Chương trình trúng thưởng',
    prizeDescription,
    conditionNote: cleanText(input.conditionNote, 300),
    validUntil
  };
}

const PRIZE_TRANSITIONS = { PENDING: ['APPROVED', 'REJECTED'], APPROVED: ['REDEEMED', 'REJECTED'], REJECTED: [], REDEEMED: [] };

module.exports = {
  hashPrizeCode,
  VOUCHER_TYPES,
  EVENT_TYPES,
  PRIZE_TRANSITIONS,
  buildEventTemplates,
  cleanText,
  normalizeVoucherInput,
  voucherUsedCount,
  voucherWindowState,
  formatVoucherPublic,
  listPublicVouchers,
  normalizeLoyaltyConfig,
  publicLoyalty,
  pointsBalance,
  pendingPoints,
  verifyLoyaltyProof,
  applyPromotions,
  commitPromotions,
  releasePromotions,
  earnPointsForOrder,
  entitledPoints,
  syncOrderPoints,
  addLedgerEntry,
  normalizePrizePolicy
};
