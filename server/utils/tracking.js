'use strict';

/**
 * The customer's tracking token (kept on the device that placed the order) stops working
 * TRACKING_TOKEN_DAYS days (whole number 1-3650, default 90) after the last thing that happened on a closed order.
 * Open orders and orders with an open dispute never expire. Shop and Admin logins are not affected.
 */
const OPEN = ['PENDING', 'CONFIRMED', 'SHIPPING', 'REQUESTED', 'QUOTED', 'ACCEPTED', 'BUYING', 'DELIVERING'];
const CLOSED = ['COMPLETED', 'CANCELLED', 'REJECTED'];
const DAY_MS = 24 * 60 * 60 * 1000;
// timestamps the server itself writes; text typed by a customer or a shop is never read as a date
const STAMP_KEYS = new Set(['createdAt', 'updatedAt', 'at', 'paidAt', 'customerConfirmedAt', 'customerConfirmedPaidAt', 'refundedFullyAt', 'paymentRevokedAt', 'openedAt', 'resolvedAt', 'quotedAt', 'requestedAt', 'rejectedAt', 'markedAt', 'recordedAt', 'verifiedAt', 'releasedAt']);
const SKIP = new Set(['items', 'shop', 'voucher', 'vietqr']);

function tokenDays() {
  const raw = String(process.env.TRACKING_TOKEN_DAYS || '').trim();
  const n = Number(raw);
  return /^\d{1,4}$/.test(raw) && n >= 1 && n <= 3650 ? n : 90;
}

// newest server-written timestamp on the record (status history, payments, refunds, dispute), never in the future
function lastActivity(rec, now) {
  let latest = 0;
  const walk = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 5) return;
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (typeof x === 'string') {
        if (!STAMP_KEYS.has(k) || x.length > 40) continue;
        const t = Date.parse(x);
        if (Number.isFinite(t) && t <= now && t > latest) latest = t;
      } else if (!SKIP.has(k)) walk(x, depth + 1);
    }
  };
  walk(rec, 0);
  return latest;
}

function trackingLive(rec, now = Date.now()) {
  if (!rec) return false;
  if (OPEN.includes(rec.status)) return true;
  if (rec.dispute && rec.dispute.status === 'OPEN') return true;
  // an unknown status gets no access at all; a closed record without a readable date is expired
  if (!CLOSED.includes(rec.status)) return false;
  const last = lastActivity(rec, now);
  return last > 0 && now - last <= tokenDays() * DAY_MS;
}

// One answer for "no such order", "wrong token" and "token expired": the reply never tells which order codes exist.
const NOT_FOUND = Object.freeze({
  error: 'Không tìm thấy đơn hàng, hoặc mã theo dõi lưu trên thiết bị này không còn hiệu lực. Chỉ thiết bị đã đặt đơn mới xem được.',
  code: 'ORDER_NOT_FOUND'
});
const notFound = (res) => res.status(404).json(NOT_FOUND);

module.exports = { trackingLive, lastActivity, tokenDays, NOT_FOUND, notFound };
