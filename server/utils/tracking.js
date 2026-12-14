'use strict';

/**
 * The customer's tracking token (kept on the device that placed the order) stops working
 * TRACKING_TOKEN_DAYS days (default 90) after the last thing that happened on a closed order.
 * Open orders and orders with an open dispute never expire. Shop and Admin logins are not affected.
 */
const CLOSED = ['COMPLETED', 'CANCELLED', 'REJECTED'];
const DAY_MS = 24 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function tokenDays() {
  const n = Number(process.env.TRACKING_TOKEN_DAYS);
  return Number.isFinite(n) && n >= 1 ? n : 90;
}

// newest timestamp anywhere on the record (status history, payments, refunds, dispute), never in the future
function lastActivity(rec, now) {
  let latest = 0;
  const walk = (v, depth) => {
    if (typeof v === 'string') {
      if (v.length <= 30 && ISO.test(v)) {
        const t = Date.parse(v);
        if (t <= now && t > latest) latest = t;
      }
    } else if (v && typeof v === 'object' && depth < 6) {
      for (const k of Object.keys(v)) walk(v[k], depth + 1);
    }
  };
  walk(rec, 0);
  return latest;
}

function trackingLive(rec, now = Date.now()) {
  if (!rec) return false;
  if (!CLOSED.includes(rec.status)) return true;
  if (rec.dispute && rec.dispute.status === 'OPEN') return true;
  const last = lastActivity(rec, now);
  if (!last) return true; // no readable date on an old record: it is not locked out by guesswork
  return now - last <= tokenDays() * DAY_MS;
}

// One answer for "no such order", "wrong token" and "token expired": the reply never tells which order codes exist.
const NOT_FOUND = Object.freeze({
  error: 'Không tìm thấy đơn hàng, hoặc mã theo dõi lưu trên thiết bị này không còn hiệu lực. Chỉ thiết bị đã đặt đơn mới xem được.',
  code: 'ORDER_NOT_FOUND'
});
const notFound = (res) => res.status(404).json(NOT_FOUND);

module.exports = { trackingLive, lastActivity, tokenDays, NOT_FOUND, notFound };
